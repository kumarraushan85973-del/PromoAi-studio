/**
 * Request parsing helpers: one place where untrusted input becomes typed data.
 */

import type { Request } from 'express';
import { ZodError, type ZodType } from 'zod';
import { AppError, zodDetails } from './errors.js';

/** Parse `body`, `query` or `params` with a schema and throw a 400 with field details. */
export function parseWith<T>(schema: ZodType<T>, value: unknown, location: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError(400, 'VALIDATION_ERROR', `Invalid ${location}`, zodDetails(result.error));
  }
  return result.data;
}

export function parseBody<T>(req: Request, schema: ZodType<T>): T {
  return parseWith(schema, req.body, 'request body');
}

export function parseQuery<T>(req: Request, schema: ZodType<T>): T {
  return parseWith(schema, req.query, 'query parameters');
}

export function parseParams<T>(req: Request, schema: ZodType<T>): T {
  return parseWith(schema, req.params, 'path parameters');
}

/** Convert any thrown value into a serialisable message without leaking stack traces. */
export function describeError(error: unknown): string {
  if (error instanceof ZodError) {
    return error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
  }
  if (error instanceof Error) return error.message;
  return String(error);
}
