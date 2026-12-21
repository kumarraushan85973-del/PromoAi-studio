/**
 * Process entrypoint: validate config, mount the app, handle signals.
 * Boot NEVER fails because an optional dependency (Redis, LLM, ComfyUI) is missing -
 * those are reported through /health/full instead.
 */

import { createServer } from 'node:http';
import { createApp } from './app.js';
import { getEnv, getEnvWarnings } from './config/env.js';
import { getLogger } from './lib/logger.js';
import { checkDatabaseConnection, disconnectDatabase } from '@promoai/database';
import { checkRedis, closeRedis } from './queue/connection.js';
import { closeQueues } from './queue/queues.js';
import { probeMediaTool } from './health/probes.js';

async function main(): Promise<void> {
  const env = getEnv();
  const logger = getLogger();

  for (const warning of getEnvWarnings()) logger.warn(warning);

  const app = createApp();
  const server = createServer(app);

  const [database, redis, ffmpeg] = await Promise.all([
    checkDatabaseConnection(),
    checkRedis(),
    probeMediaTool(env.FFMPEG_PATH),
  ]);

  server.listen(env.PORT, env.HOST, () => {
    logger.info(
      {
        url: `http://${env.HOST}:${env.PORT}`,
        nodeEnv: env.NODE_ENV,
        executionMode: env.AI_EXECUTION_MODE,
        database: database.connected ? 'ok' : `unavailable (${database.detail})`,
        redis: redis.connected ? 'ok' : `unavailable (${redis.detail})`,
        ffmpeg: ffmpeg.available ? ffmpeg.version : 'unavailable',
        llm: `${env.LLM_PROVIDER} @ ${env.LLM_BASE_URL} (model ${env.LLM_MODEL})`,
      },
      'PromoAI backend listening',
    );

    if (!database.connected) {
      logger.error(
        'PostgreSQL is not reachable. Register/login/projects will return 503 until it is running. See /health/full.',
      );
    }
    if (!redis.connected) {
      logger.warn('Redis is not reachable. Background jobs are disabled (reported by /health/full).');
    }
  });

  const shutdown = async (signal: string): Promise<void> => {
    logger.info({ signal }, 'shutting down');
    server.close(async () => {
      await Promise.allSettled([closeQueues(), closeRedis(), disconnectDatabase()]);
      logger.info('shutdown complete');
      process.exit(0);
    });
    setTimeout(() => {
      logger.error('forced shutdown after timeout');
      process.exit(1);
    }, 10_000).unref();
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    logger.error({ reason }, 'unhandled promise rejection');
  });
  process.on('uncaughtException', (error) => {
    logger.fatal({ err: error }, 'uncaught exception');
    void shutdown('uncaughtException');
  });
}

main().catch((error) => {
  // Logger may not be initialised yet if env validation failed.
  console.error('Fatal startup error:', error instanceof Error ? error.message : error);
  process.exit(1);
});
