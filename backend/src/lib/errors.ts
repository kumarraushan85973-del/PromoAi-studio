/**
 * Typed application errors and the central error handler.
 *
 * Every failure leaves the API in the same `{ ok: false, error: {...} }` envelope so the
 * frontend has exactly one error path to render.
 */

import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { getLogger, redactUrlToken } from './logger.js';

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Array<{ path: string; message: string }>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Array<{ path: string; message: string }>,
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message: string, details?: Array<{ path: string; message: string }>) =>
  new AppError(400, 'BAD_REQUEST', message, details);

export const unauthorized = (message = 'Authentication required') =>
  new AppError(401, 'UNAUTHORIZED', message);

export const forbidden = (message = 'You do not have access to this resource') =>
  new AppError(403, 'FORBIDDEN', message);

export const notFound = (message = 'Resource not found') => new AppError(404, 'NOT_FOUND', message);

export const conflict = (message: string) => new AppError(409, 'CONFLICT', message);

export const serviceUnavailable = (
  message: string,
  details?: Array<{ path: string; message: string }>,
) => new AppError(503, 'SERVICE_UNAVAILABLE', message, details);

/** Map a ZodError into the public `details` shape. */
export function zodDetails(error: ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((issue) => ({
    path: issue.path.join('.') || '(root)',
    message: issue.message,
  }));
}

interface CodedError {
  code?: unknown;
  name?: unknown;
}

/**
 * Translate Prisma/kernel errors that we can describe meaningfully.
 * Anything else becomes a 500 with a generic message (never leak internals to clients).
 */
function translateKnownError(error: unknown): AppError | null {
  if (!(error instanceof Error)) return null;
  const candidate = error as Error & CodedError;

  if (typeof candidate.name === 'string' && candidate.name === 'PrismaClientInitializationError') {
    return serviceUnavailable(
      'Database is unavailable. Check DATABASE_URL and that PostgreSQL is running.',
    );
  }

  if (typeof candidate.code === 'string' && /^P\d{4}$/.test(candidate.code)) {
    switch (candidate.code) {
      case 'P2002':
        return conflict('A record with that value already exists');
      case 'P2025':
        return notFound('The requested record does not exist');
      case 'P1001':
        return serviceUnavailable(
          'Database is unreachable. Check DATABASE_URL and that PostgreSQL is running.',
        );
      case 'P1003':
        return serviceUnavailable('Database does not exist. Run `npm run db:push`.');
      default:
        return new AppError(500, `PRISMA_${candidate.code}`, 'A database error occurred');
    }
  }

  // Raw Node socket errors from ioredis / fetch
  if (candidate.code === 'ECONNREFUSED' || candidate.code === 'ENOTFOUND') {
    return serviceUnavailable(
      'A dependent service refused the connection. Check that PostgreSQL and Redis are running.',
    );
  }

  return null;
}

/**
 * express.json() raises a SyntaxError with `status`/`type` set: malformed client payloads
 * are 4xx, not server faults. Also covers the 413 case for oversized bodies.
 */
function isBodyParserError(error: unknown): error is Error & { status: number; type: string } {
  if (!(error instanceof Error)) return false;
  const candidate = error as Error & { status?: unknown; type?: unknown };
  const knownTypes = new Set(['entity.parse.failed', 'entity.too.large', 'encoding.unsupported']);
  return typeof candidate.status === 'number' && typeof candidate.type === 'string' && knownTypes.has(candidate.type);
}

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(notFound(`No route matches ${req.method} ${redactUrlToken(req.originalUrl)}`));
}


export function errorHandler(
  error: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const logger = getLogger();

  if (res.headersSent) {
    logger.error({ err: error, requestId: req.id }, 'error after headers sent');
    return;
  }

  let appError: AppError;

  if (error instanceof AppError) {
    appError = error;
  } else if (error instanceof ZodError) {
    appError = new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', zodDetails(error));
  } else if (isBodyParserError(error)) {
    appError = new AppError(400, 'INVALID_REQUEST_BODY', error.message);
  } else {
    appError = translateKnownError(error) ?? new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
  }

  const logPayload = {
    requestId: req.id,
    method: req.method,
    // Redacted: media requests carry the token as a query parameter and failures are logged.
    path: redactUrlToken(req.originalUrl),
    statusCode: appError.statusCode,
    code: appError.code,
    err: error instanceof Error ? { message: error.message, stack: error.stack } : error,
  };

  if (appError.statusCode >= 500) {
    logger.error(logPayload, 'request failed');
  } else {
    logger.warn({ ...logPayload, err: undefined }, 'request rejected');
  }

  res.status(appError.statusCode).json({
    ok: false,
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details ? { details: appError.details } : {}),
    },
  });
}
