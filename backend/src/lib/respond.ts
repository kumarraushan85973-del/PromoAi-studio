/**
 * HTTP response helpers so every endpoint emits the identical envelope.
 */

import type { Response } from 'express';
import type { PaginatedResult } from '@promoai/shared';

export function ok<T>(res: Response, data: T, statusCode = 200): void {
  res.status(statusCode).json({ ok: true, data });
}

export function created<T>(res: Response, data: T): void {
  ok(res, data, 201);
}

export function noContent(res: Response): void {
  res.status(204).end();
}

export function paginated<T>(res: Response, result: PaginatedResult<T>): void {
  ok(res, result);
}

/** Build a PaginatedResult from Prisma-style count rows. */
export function toPaginated<T>(
  items: T[],
  total: number,
  page: number,
  pageSize: number,
): PaginatedResult<T> {
  return {
    items,
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}
