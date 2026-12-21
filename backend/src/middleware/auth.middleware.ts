/**
 * Authentication middleware: bearer-token extraction, verification, role guards.
 */

import type { NextFunction, Request, Response } from 'express';
import { verifyAccessToken } from '../lib/jwt.js';
import { forbidden, unauthorized } from '../lib/errors.js';
import type { UserRole } from '@promoai/shared';

export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      throw unauthorized('Missing bearer token');
    }
    const token = header.slice('Bearer '.length).trim();
    if (!token) throw unauthorized('Empty bearer token');

    const claims = await verifyAccessToken(token);
    req.auth = { userId: claims.sub, email: claims.email, role: claims.role };
    next();
  } catch (error) {
    next(error);
  }
}

/** Guard requiring one of the given roles. Use after `authenticate`. */
export function requireRole(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(unauthorized());
      return;
    }
    if (roles.length > 0 && !roles.includes(req.auth.role)) {
      next(forbidden());
      return;
    }
    next();
  };
}

/** Narrow `req.auth` for handlers that run behind `authenticate`. */
export function requireAuth(req: Request): NonNullable<Request['auth']> {
  if (!req.auth) throw unauthorized();
  return req.auth;
}

/**
 * Authentication for rendered media (Phase 6).
 *
 * A `<video>` element and a plain download link cannot set an `Authorization` header, so this
 * variant also accepts the token as a `?token=` query parameter. The header still wins when both
 * are present. The request logger redacts the parameter so it never lands in the logs.
 */
export async function authenticateMedia(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.headers.authorization;
    const fromHeader = header?.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    const fromQuery = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const token = fromHeader || fromQuery;
    if (!token) throw unauthorized('Missing bearer token');

    const claims = await verifyAccessToken(token);
    req.auth = { userId: claims.sub, email: claims.email, role: claims.role };
    next();
  } catch (error) {
    next(error);
  }
}
