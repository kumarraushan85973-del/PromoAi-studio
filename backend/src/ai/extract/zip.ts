/**
 * Safe archive extraction for ZIP uploads (Phase 2 hardening).
 *
 * A ZIP is untrusted input. This module defends against:
 *  - path traversal (`../`, absolute paths, drive letters, UNC),
 *  - symlinks and other non-regular entries,
 *  - zip bombs (entry count, per-entry size and total uncompressed size),
 *  - "pedit" nesting: nested archives are skipped, not expanded.
 *
 * It never writes outside the destination directory it is given.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, normalize, relative, resolve, sep } from 'node:path';
import { createChildLogger } from '../../lib/logger.js';

const logger = createChildLogger('zip');

export interface ZipLimits {
  maxEntries: number;
  maxTotalBytes: number;
  maxEntryBytes: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxEntries: 500,
  maxTotalBytes: 200 * 1024 * 1024,
  maxEntryBytes: 32 * 1024 * 1024,
};

/** Directories that never contain project documentation worth sending to an LLM. */
const SKIP_DIRECTORIES = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  'dist',
  'build',
  'out',
  '.next',
  'coverage',
  '__pycache__',
  '.venv',
  'venv',
  '.idea',
  '.vscode',
  'vendor',
  'target',
]);

/** Files that are never documentation. */
const SKIP_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.tiff', '.svg',
  '.mp4', '.mov', '.avi', '.mkv', '.webm', '.mp3', '.wav', '.ogg',
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.zip', '.gz', '.tar', '.7z', '.rar',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.wasm',
  '.db', '.sqlite', '.sqlite3', '.lock',
]);

const DOCUMENT_EXTENSIONS = new Set([
  '.md', '.markdown', '.txt', '.rst', '.adoc',
  '.json', '.yaml', '.yml', '.toml', '.ini',
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
  '.py', '.rb', '.go', '.rs', '.java', '.kt', '.cs', '.php', '.swift',
  '.sql', '.prisma', '.graphql', '.html', '.css', '.scss',
  '.env.example', '.gitignore',
]);

export class UnsafeArchiveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeArchiveError';
  }
}

/**
 * Resolve an archive entry name to a path inside `destination`.
 * Throws when the entry would escape it.
 */
export function resolveSafeEntryPath(destination: string, entryName: string): string {
  if (entryName.includes('\0')) throw new UnsafeArchiveError('Archive entry contains a NUL byte');

  const normalisedName = entryName.replace(/\\/g, '/');

  if (normalisedName.startsWith('/')) {
    throw new UnsafeArchiveError(`Absolute path in archive: ${entryName}`);
  }
  if (/^[a-zA-Z]:/.test(normalisedName)) {
    throw new UnsafeArchiveError(`Drive-letter path in archive: ${entryName}`);
  }
  if (normalisedName.startsWith('//')) {
    throw new UnsafeArchiveError(`UNC path in archive: ${entryName}`);
  }

  const root = resolve(destination);
  const target = resolve(root, normalize(normalisedName));
  const rel = relative(root, target);

  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new UnsafeArchiveError(`Archive entry escapes the extraction directory: ${entryName}`);
  }
  // Belt and braces: the resolved path must live physically inside the root.
  if (!target.startsWith(root + sep)) {
    throw new UnsafeArchiveError(`Archive entry escapes the extraction directory: ${entryName}`);
  }
  return target;
}

/** Should this archive entry be skipped as noise? */
export function shouldSkipEntry(entryName: string): boolean {
  const parts = entryName.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length === 0) return true;
  if (parts.some((part) => SKIP_DIRECTORIES.has(part.toLowerCase()))) return true;
  if (parts.some((part) => part === '__MACOSX')) return true;

  const lower = entryName.toLowerCase();
  if (lower.endsWith('.ds_store') || lower.endsWith('thumbs.db')) return true;

  const lastDot = lower.lastIndexOf('.');
  if (lastDot > -1 && SKIP_EXTENSIONS.has(lower.slice(lastDot))) return true;

  return false;
}

/** Is this path something we would ask the LLM to read? */
export function isDocumentLike(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.env.example') || lower.endsWith('.gitignore')) return true;
  const lastDot = lower.lastIndexOf('.');
  if (lastDot === -1) return false;
  return DOCUMENT_EXTENSIONS.has(lower.slice(lastDot));
}

export interface ZipExtractionResult {
  /** Relative paths of files written, POSIX separators. */
  files: string[];
  totalBytes: number;
  skipped: number;
  warnings: string[];
}

/**
 * Unpack a ZIP buffer into `destination`.
 *
 * Uses `fflate` (pure JS, no native build) and validates every entry before writing it.
 */
export async function extractZipSafe(
  archive: Buffer,
  destination: string,
  limits: ZipLimits = DEFAULT_ZIP_LIMITS,
): Promise<ZipExtractionResult> {
  const { unzipSync } = await import('fflate');

  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(archive));
  } catch (error) {
    throw new UnsafeArchiveError(
      `The archive could not be read: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const names = Object.keys(entries);
  if (names.length > limits.maxEntries) {
    throw new UnsafeArchiveError(
      `Archive contains ${names.length} entries, which exceeds the limit of ${limits.maxEntries}.`,
    );
  }

  const files: string[] = [];
  const warnings: string[] = [];
  let totalBytes = 0;
  let skipped = 0;

  for (const name of names) {
    // Directory entries are implicit when files are written.
    if (name.endsWith('/')) continue;

    const target = resolveSafeEntryPath(destination, name);

    if (shouldSkipEntry(name)) {
      skipped += 1;
      continue;
    }

    const data = entries[name];
    if (!data) continue;
    const size = data.byteLength;
    if (size > limits.maxEntryBytes) {
      warnings.push(`Skipped ${name}: ${(size / 1024 / 1024).toFixed(1)} MB exceeds the per-file limit.`);
      skipped += 1;
      continue;
    }
    totalBytes += size;
    if (totalBytes > limits.maxTotalBytes) {
      throw new UnsafeArchiveError(
        `Archive expands beyond the ${(limits.maxTotalBytes / 1024 / 1024).toFixed(0)} MB extraction limit.`,
      );
    }

    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, data);
    files.push(relative(resolve(destination), target).split(sep).join('/'));
  }

  if (files.length === 0) {
    throw new UnsafeArchiveError(
      'The archive contained no readable files after skipping binaries, dependency directories and nested archives.',
    );
  }

  logger.info({ files: files.length, skipped, totalBytes }, 'archive extracted');
  return { files, totalBytes, skipped, warnings };
}
