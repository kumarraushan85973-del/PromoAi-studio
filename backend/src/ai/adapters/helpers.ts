/**
 * Shared helpers for AI adapters.
 *
 * The single rule enforced here: an adapter that cannot run MUST return a `not_configured`
 * result carrying the reason and remedy. Nothing in this folder may invent output.
 */

import type { GenerationOutcome, GenerationResult } from '@promoai/shared';
import { createChildLogger } from '../../lib/logger.js';

export const adapterLogger = createChildLogger('ai');

/** Translate an adapter result into the honest outcome the API returns. */
export function outcomeOf<T>(result: GenerationResult<T>): GenerationOutcome {
  if (result.available) return { succeeded: true, status: 'completed', reason: null, remedy: null };
  return {
    succeeded: false,
    status: result.status,
    reason: result.reason,
    remedy: result.remedy ?? null,
  };
}

export interface NotConfiguredOptions {
  provider: string;
  reason: string;
  remedy: string;
  startedAt?: number;
}

/** Build a truthful `available: false` result. */
export function notConfigured<T>(options: NotConfiguredOptions): GenerationResult<T> {
  return {
    available: false,
    status: 'not_configured',
    provider: options.provider,
    reason: options.reason,
    remedy: options.remedy,
    durationMs: Date.now() - (options.startedAt ?? Date.now()),
  };
}

/** Build a `failed` result for an adapter that is configured but errored. */
export function failed<T>(provider: string, reason: string, startedAt: number): GenerationResult<T> {
  return {
    available: false,
    status: 'failed',
    provider,
    reason,
    durationMs: Date.now() - startedAt,
  };
}

/** Build a successful result. Only call this with output that genuinely exists. */
export function completed<T>(
  provider: string,
  output: T,
  startedAt: number,
  extra: { model?: string; partial?: boolean; warnings?: string[] } = {},
): GenerationResult<T> {
  return {
    available: true,
    status: 'completed',
    provider,
    output,
    durationMs: Date.now() - startedAt,
    ...(extra.model ? { model: extra.model } : {}),
    ...(extra.partial !== undefined ? { partial: extra.partial } : {}),
    ...(extra.warnings && extra.warnings.length > 0 ? { warnings: extra.warnings } : {}),
  };
}

/** Fetch with timeout, returning a discriminated result instead of throwing. */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<{ ok: true; response: Response } | { ok: false; error: string }> {
  const { timeoutMs = 5000, ...rest } = init;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...rest, signal: controller.signal });
    return { ok: true, response };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.name === 'AbortError'
          ? `Request to ${url} timed out after ${timeoutMs}ms`
          : error.message
        : String(error);
    return { ok: false, error: message };
  } finally {
    clearTimeout(timer);
  }
}
