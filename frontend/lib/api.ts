/**
 * Browser-side API client.
 *
 * Single place that knows the response envelope, attaches the bearer token and turns a
 * non-2xx response into a typed `ApiClientError` carrying the server's honest message.
 */

import type { ApiResponse } from '@promoai/shared';

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/$/, '') ?? 'http://127.0.0.1:4000';

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Array<{ path: string; message: string }>;

  constructor(status: number, code: string, message: string, details?: Array<{ path: string; message: string }>) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const TOKEN_KEY = 'promoai.token';

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  if (token) window.localStorage.setItem(TOKEN_KEY, token);
  else window.localStorage.removeItem(TOKEN_KEY);
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /** Skip the Authorization header (used by the public health widget). */
  anonymous?: boolean;
}

export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, signal, anonymous = false } = options;

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const token = anonymous ? null : getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
      cache: 'no-store',
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiClientError(
      0,
      'NETWORK_ERROR',
      `Cannot reach the PromoAI API at ${API_BASE_URL}. Is the backend running?`,
    );
  }

  if (response.status === 204) return undefined as T;

  let payload: ApiResponse<T>;
  try {
    payload = (await response.json()) as ApiResponse<T>;
  } catch {
    throw new ApiClientError(response.status, 'INVALID_RESPONSE', 'The API returned a non-JSON response');
  }

  if (!payload.ok) {
    throw new ApiClientError(response.status, payload.error.code, payload.error.message, payload.error.details);
  }
  return payload.data;
}

/**
 * Turn a `VideoSummary.fileUrl` (or `thumbnailUrl`) into a URL a `<video>`, `<img>` or download
 * link can use.
 *
 * The API returns a path (`/api/v1/...`), which resolves against the frontend origin and 404s;
 * and browser media requests cannot send an `Authorization` header. So the absolute backend URL is
 * built here and the current token is appended as `?token=` - only the media routes accept it that
 * way. The backend redacts it before logging.
 */
export function mediaUrl(fileUrl: string, options: { download?: boolean } = {}): string {
  const absolute = fileUrl.startsWith('http') ? fileUrl : `${API_BASE_URL}${fileUrl}`;
  const token = getToken();
  const url = new URL(absolute);
  if (token) url.searchParams.set('token', token);
  if (options.download) url.searchParams.set('download', '1');
  return url.toString();
}

/** Fetch an endpoint outside /api/v1 (e.g. /health/full). */
export async function fetchHealth<T>(): Promise<T> {
  const response = await fetch(`${API_BASE_URL}/health/full`, { cache: 'no-store' });
  const payload = (await response.json()) as ApiResponse<T>;
  if (!payload.ok) throw new ApiClientError(response.status, 'HEALTH_ERROR', 'Health check failed');
  return payload.data;
}

/**
 * Upload a file as the raw request body (`application/octet-stream`), with the original name
 * in `X-File-Name`. Kept separate from `apiFetch` because the body is binary.
 */
export async function apiUpload<T>(
  path: string,
  file: File,
  options: { signal?: AbortSignal } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/octet-stream',
    'X-File-Name': encodeURIComponent(file.name),
  };
  if (file.type) headers['X-File-Type'] = file.type;

  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/v1${path}`, {
      method: 'POST',
      headers,
      body: file,
      signal: options.signal,
      cache: 'no-store',
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiClientError(
      0,
      'NETWORK_ERROR',
      `Cannot reach the PromoAI API at ${API_BASE_URL}. Is the backend running?`,
    );
  }

  let payload: ApiResponse<T>;
  try {
    payload = (await response.json()) as ApiResponse<T>;
  } catch {
    throw new ApiClientError(response.status, 'INVALID_RESPONSE', 'The API returned a non-JSON response');
  }

  if (!payload.ok) {
    throw new ApiClientError(response.status, payload.error.code, payload.error.message, payload.error.details);
  }
  return payload.data;
}
