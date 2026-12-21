/**
 * Express application factory.
 *
 * Split from `server.ts` so tests can mount the app with supertest and never bind a port.
 */

import express, { type Express } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import { randomUUID } from 'node:crypto';
import { pinoHttp } from 'pino-http';
import { corsOrigins, getEnv } from './config/env.js';
import { getLogger, redactUrlToken } from './lib/logger.js';
import { errorHandler, notFoundHandler } from './lib/errors.js';
import { apiRateLimiter } from './middleware/rate-limit.middleware.js';
import apiV1 from './routes/index.js';
import healthRoutes from './routes/health.routes.js';

export function createApp(): Express {
  const env = getEnv();
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: env.NODE_ENV === 'production' ? undefined : false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(
    cors({
      origin: (origin, callback) => {
        const allowed = corsOrigins(env);
        if (!origin || allowed.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error(`Origin ${origin} is not allowed by CORS`));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    }),
  );
  app.use(compression());

  // Request id: honour an inbound X-Request-Id when present, otherwise mint one.
  app.use((req, res, next) => {
    const inbound = req.headers['x-request-id'];
    req.id = typeof inbound === 'string' && inbound.length > 0 && inbound.length <= 128 ? inbound : randomUUID();
    res.setHeader('X-Request-Id', req.id);
    next();
  });

  app.use(
    pinoHttp({
      logger: getLogger(),
      genReqId: (req) => (req as express.Request).id,
      autoLogging: { ignore: (req) => req.url?.startsWith('/health') ?? false },
      // Media requests authenticate with `?token=`; never write that token to the log.
      serializers: {
        req: (req) => ({
          id: req.id,
          method: req.method,
          url: redactUrlToken(req.url),
        }),
      },
      customLogLevel: (_req, res, err) => {
        if (err || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
    }),
  );

  // JSON body limit is small; the upload route in Phase 2 takes a raw binary body under its
  // own, larger limit instead (see routes/projects.routes.ts).
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  app.get('/', (_req, res) => {
    res.json({
      ok: true,
      data: {
        service: 'PromoAI Studio API',
        version: '0.1.0',
        docs: '/api/v1/system/capabilities',
        health: '/health/full',
      },
    });
  });

  app.use('/health', healthRoutes);
  app.use('/api/v1', apiRateLimiter(), apiV1);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
