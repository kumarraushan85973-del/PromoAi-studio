/**
 * Redis + BullMQ connection management.
 *
 * Redis is optional in local development. When it is absent the queue layer reports
 * `not_configured` and job submission fails honestly with a 503 rather than pretending
 * a render was queued.
 */

import { Redis } from 'ioredis';
import { getEnv } from '../config/env.js';
import { createChildLogger } from '../lib/logger.js';

const logger = createChildLogger('queue');

let sharedClient: Redis | null = null;
let lastError: string | null = null;
/** Count of consecutive connection failures, used to stop the retry loop and log once. */
let consecutiveFailures = 0;
let hasLoggedFirstFailure = false;

export function redisConfigured(): boolean {
  const env = getEnv();
  return env.QUEUE_ENABLED || env.REDIS_URL.trim().length > 0;
}

/** Lazily create (and memoise) the Redis client. `lazyConnect` keeps boot fast and safe. */
export function getRedisClient(): Redis {
  if (sharedClient) return sharedClient;
  const env = getEnv();
  const client = new Redis(env.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    // Stop retrying after a few attempts: a missing Redis is a configuration fact, not a
    // transient fault, and retrying forever floods the log. Reconnection is attempted on
    // the next explicit health probe or job submission.
    retryStrategy: (times) => (times > 5 ? null : Math.min(times * 500, 5000)),
    connectionName: 'promoai-backend',
  });

  client.on('error', (error: Error) => {
    lastError = error.message;
    consecutiveFailures += 1;
    // Log the first failure once at warn level, then stay quiet until recovery.
    if (!hasLoggedFirstFailure) {
      hasLoggedFirstFailure = true;
      logger.warn(
        { err: error.message },
        'redis unavailable; background jobs disabled (set QUEUE_ENABLED=true once Redis is running)',
      );
    }
  });
  client.on('ready', () => {
    lastError = null;
    consecutiveFailures = 0;
    hasLoggedFirstFailure = false;
    logger.info('redis ready');
  });

  sharedClient = client;
  return client;
}

export interface RedisStatus {
  connected: boolean;
  detail: string;
  latencyMs?: number;
}

/** Probe Redis with PING. Never throws. */
export async function checkRedis(): Promise<RedisStatus> {
  const env = getEnv();
  if (!env.QUEUE_ENABLED) {
    // Still probe: the endpoint may exist even when queueing is disabled by config.
    const configured = env.REDIS_URL.trim().length > 0;
    if (!configured) {
      return { connected: false, detail: 'REDIS_URL not configured; background jobs disabled' };
    }
  }

  const startedAt = Date.now();
  // If the previous client gave up (retryStrategy returned null), discard it so a fresh
  // connection attempt is made. This is what allows recovery once Redis is started.
  if (sharedClient && sharedClient.status === 'end') {
    sharedClient = null;
    hasLoggedFirstFailure = false;
  }
  const client = getRedisClient();
  try {
    if (client.status === 'wait') {
      await client.connect();
    }
    const pong = await client.ping();
    return {
      connected: pong === 'PONG',
      detail: pong === 'PONG' ? `Redis reachable at ${env.REDIS_URL}` : `Unexpected PING reply: ${pong}`,
      latencyMs: Date.now() - startedAt,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : lastError ?? String(error);
    return {
      connected: false,
      detail: `Redis unavailable at ${env.REDIS_URL}: ${message}. Start Redis or set QUEUE_ENABLED=false.`,
      latencyMs: Date.now() - startedAt,
    };
  }
}

export async function closeRedis(): Promise<void> {
  if (!sharedClient) return;
  try {
    await sharedClient.quit();
  } catch {
    sharedClient.disconnect();
  } finally {
    sharedClient = null;
  }
}
