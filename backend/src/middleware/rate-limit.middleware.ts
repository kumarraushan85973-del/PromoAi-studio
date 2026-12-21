/**
 * Rate limiting. Two tiers:
 *  - API-wide limiter  (RATE_LIMIT_MAX per RATE_LIMIT_WINDOW_MS)
 *  - Auth limiter      (AUTH_RATE_LIMIT_MAX, brute-force protection)
 * Disabled automatically under NODE_ENV=test so the suite is deterministic.
 */

import rateLimit, { type RateLimitRequestHandler } from 'express-rate-limit';
import type { Request, Response } from 'express';
import { getEnv } from '../config/env.js';

function handler(_req: Request, res: Response): void {
  res.status(429).json({
    ok: false,
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many requests. Please slow down and try again shortly.',
    },
  });
}

function build(max: number, windowMs: number): RateLimitRequestHandler {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler,
    skip: () => getEnv().NODE_ENV === 'test',
  });
}

export function apiRateLimiter(): RateLimitRequestHandler {
  const env = getEnv();
  return build(env.RATE_LIMIT_MAX, env.RATE_LIMIT_WINDOW_MS);
}

export function authRateLimiter(): RateLimitRequestHandler {
  const env = getEnv();
  return build(env.AUTH_RATE_LIMIT_MAX, env.RATE_LIMIT_WINDOW_MS);
}
