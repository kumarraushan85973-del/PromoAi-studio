/**
 * Upload storage (Phase 2).
 *
 * A file is written under `STORAGE_ROOT/uploads/<userId>/<random>/<safe-name>` so the
 * on-disk name never depends on client input. Metadata (name, MIME type, size, checksum)
 * is returned for the caller to persist.
 */

import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { getEnv } from '../config/env.js';
import { badRequest } from '../lib/errors.js';

/** Extensions the upload endpoint accepts, mapped to the recorded source type. */
export const ALLOWED_UPLOADS = {
  '.pdf': 'PDF',
  '.docx': 'DOCX',
  '.md': 'MARKDOWN',
  '.markdown': 'MARKDOWN',
  '.txt': 'TEXT',
  '.zip': 'ZIP',
} as const;

export type AllowedUploadExtension = keyof typeof ALLOWED_UPLOADS;
export type UploadSourceType = (typeof ALLOWED_UPLOADS)[AllowedUploadExtension];

export interface StoredUpload {
  id: string;
  storedPath: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  checksum: string;
  sourceType: UploadSourceType;
  extension: AllowedUploadExtension;
}

/** Reject a name that could traverse directories, and flatten it to a display name. */
export function sanitiseOriginalName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'upload';
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001F<>:"|?*]/g, '_').trim();
  if (cleaned.length === 0 || cleaned === '.' || cleaned === '..') {
    throw badRequest('The uploaded file has no usable name');
  }
  return cleaned.slice(0, 200);
}

export function resolveUploadExtension(name: string): AllowedUploadExtension {
  const extension = extname(name).toLowerCase();
  if (!(extension in ALLOWED_UPLOADS)) {
    throw badRequest(
      `Unsupported file type "${extension || '(none)'}". Allowed: ${Object.keys(ALLOWED_UPLOADS).join(', ')}`,
    );
  }
  return extension as AllowedUploadExtension;
}

/** Where a user's uploads live, guaranteed to be inside STORAGE_ROOT. */
export function uploadRoot(userId: string): string {
  const root = resolve(getEnv().STORAGE_ROOT, 'uploads', userId);
  const storageRoot = resolve(getEnv().STORAGE_ROOT) + sep;
  if (!root.startsWith(storageRoot)) {
    throw badRequest('Invalid storage path');
  }
  return root;
}

/**
 * Resolve a stored path read back from the database and confirm it still lives inside
 * STORAGE_ROOT. This is the guard that stops a tampered row from reading arbitrary files.
 */
export function resolveStoredPath(storedPath: string): string {
  const root = resolve(getEnv().STORAGE_ROOT) + sep;
  const target = resolve(storedPath);
  if (!target.startsWith(root)) {
    throw badRequest('Stored file path is outside the storage root');
  }
  return target;
}

export async function saveUpload(input: {
  userId: string;
  originalName: string;
  mimeType?: string;
  bytes: Buffer;
}): Promise<StoredUpload> {
  const env = getEnv();
  const originalName = sanitiseOriginalName(input.originalName);
  const extension = resolveUploadExtension(originalName);

  if (input.bytes.byteLength === 0) throw badRequest('The uploaded file is empty');
  if (input.bytes.byteLength > env.MAX_UPLOAD_BYTES) {
    throw badRequest(
      `File is ${(input.bytes.byteLength / 1024 / 1024).toFixed(1)} MB; the limit is ${(env.MAX_UPLOAD_BYTES / 1024 / 1024).toFixed(0)} MB.`,
    );
  }

  const checksum = createHash('sha256').update(input.bytes).digest('hex');
  const id = randomUUID();
  const directory = join(uploadRoot(input.userId), id);
  await mkdir(directory, { recursive: true });

  // On-disk name is derived from a generated id, never from the client's string.
  const storedPath = join(directory, `source${extension}`);
  await writeFile(storedPath, input.bytes);

  return {
    id,
    storedPath,
    originalName,
    mimeType: input.mimeType?.trim() || guessMimeType(extension),
    sizeBytes: input.bytes.byteLength,
    checksum,
    sourceType: ALLOWED_UPLOADS[extension],
    extension,
  };
}

export async function readStoredFile(storedPath: string): Promise<Buffer> {
  return readFile(resolveStoredPath(storedPath));
}

export async function storedFileSize(storedPath: string): Promise<number> {
  const info = await stat(resolveStoredPath(storedPath));
  return info.size;
}

/** Best effort: a failed delete must not fail the request that asked for it. */
export async function deleteStoredFile(storedPath: string): Promise<void> {
  try {
    await unlink(resolveStoredPath(storedPath));
  } catch {
    // Already gone, or never written. Nothing to report.
  }
}

function guessMimeType(extension: AllowedUploadExtension): string {
  switch (extension) {
    case '.pdf':
      return 'application/pdf';
    case '.docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case '.md':
    case '.markdown':
      return 'text/markdown';
    case '.txt':
      return 'text/plain';
    case '.zip':
      return 'application/zip';
    default:
      return 'application/octet-stream';
  }
}
