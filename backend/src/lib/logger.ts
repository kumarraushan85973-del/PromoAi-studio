/**
 * Structured logging (pino). One instance shared across the app.
 */

import pino, { type Logger } from 'pino';
import { getEnv } from '../config/env.js';

let loggerInstance: Logger | null = null;

export function getLogger(): Logger {
  if (loggerInstance) return loggerInstance;
  const env = getEnv();
  loggerInstance = pino({
    level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
    base: { service: 'promoai-backend' },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'password',
        'passwordHash',
        'token',
        '*.password',
      ],
      censor: '[redacted]',
    },
  });
  return loggerInstance;
}

/** Child logger scoped to a module. */
export function createChildLogger(name: string): Logger {
  return getLogger().child({ module: name });
}

/**
 * Strip a `?token=` value out of a URL before it is logged.
 *
 * The rendered-media route accepts the token as a query parameter, because a `<video>` element
 * cannot set an Authorization header. That must not mean the token ends up in the log file.
 */
export function redactUrlToken(url: string | undefined): string | undefined {
  if (!url) return url;
  return url.replace(/([?&]token=)[^&#]*/gi, '$1[redacted]');
}
