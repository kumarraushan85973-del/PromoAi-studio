/**
 * FFmpeg / FFprobe wrapper for PromoAI Studio.
 *
 * Phase 1 implements the foundation only: binary discovery, capability probing and
 * media inspection (real ffprobe output). Rendering operations are declared in
 * `operations.ts` as typed, unimplemented entry points that throw - they never
 * return a fake success.
 */

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface MediaToolInfo {
  name: 'ffmpeg' | 'ffprobe';
  available: boolean;
  version: string | null;
  path: string;
  detail: string;
  encoders: string[];
  filters: string[];
}

export interface ProbeStream {
  index: number;
  codecType: 'video' | 'audio' | 'subtitle' | 'data' | 'unknown';
  codecName: string | null;
  width?: number;
  height?: number;
  frameRate?: number;
  sampleRate?: number;
  channels?: number;
  durationSeconds?: number;
}

export interface MediaInfo {
  path: string;
  formatName: string | null;
  durationSeconds: number | null;
  sizeBytes: number | null;
  bitRate: number | null;
  streams: ProbeStream[];
}

export class MediaToolError extends Error {
  readonly tool: string;
  readonly exitCode: number | null;
  readonly stderr: string;

  constructor(tool: string, message: string, exitCode: number | null, stderr: string) {
    super(message);
    this.name = 'MediaToolError';
    this.tool = tool;
    this.exitCode = exitCode;
    this.stderr = stderr;
  }
}

export interface MediaToolOptions {
  ffmpegPath?: string;
  ffprobePath?: string;
  timeoutMs?: number;
}

async function run(
  binary: string,
  args: string[],
  timeoutMs: number,
): Promise<{ stdout: string; stderr: string }> {
  try {
    return await execFileAsync(binary, args, {
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
  } catch (error) {
    const candidate = error as NodeJS.ErrnoException & { code?: number | string; stdout?: string; stderr?: string };
    if (candidate.code === 'ENOENT') {
      throw new MediaToolError(binary, `Executable not found: ${binary}. Install FFmpeg or set the path.`, null, '');
    }
    throw new MediaToolError(
      binary,
      `${binary} failed: ${candidate.message}`,
      typeof candidate.code === 'number' ? candidate.code : null,
      candidate.stderr ?? '',
    );
  }
}

function parseVersion(text: string): string | null {
  return /version\s+(\S+)/.exec(text.split('\n')[0] ?? '')?.[1] ?? null;
}

/** Probe ffmpeg: version, available encoders and a few filters the pipeline needs. */
export async function inspectFfmpeg(options: MediaToolOptions = {}): Promise<MediaToolInfo> {
  const binary = options.ffmpegPath ?? process.env.FFMPEG_PATH ?? 'ffmpeg';
  const timeoutMs = options.timeoutMs ?? 15_000;
  const version = await run(binary, ['-version'], timeoutMs);

  let encoders: string[] = [];
  let filters: string[] = [];
  try {
    const enc = await run(binary, ['-hide_banner', '-encoders'], timeoutMs);
    encoders = enc.stdout
      .split('\n')
      .map((line) => {
        // Format: " V....D libx264   H.264 ..." -> whitespace-split, flags then name.
        const parts = line.trim().split(/\s+/);
        return parts.length >= 2 && /^[VAS][A-Z.]{5}$/.test(parts[0] ?? '') ? parts[1] : undefined;
      })
      .filter((name): name is string => Boolean(name));

    const fil = await run(binary, ['-hide_banner', '-filters'], timeoutMs);
    filters = fil.stdout
      .split('\n')
      .map((line) => {
        // Format: " .. ass   V->V   Render ASS ..." -> tokens: flags, name, io, description
        const tokens = line.trim().split(/\s+/);
        const hasIo = tokens.slice(1, 3).some((token) => /^[A-Z]+->[A-Z]+$/.test(token));
        return hasIo ? tokens[1] : undefined;
      })
      .filter((name): name is string => Boolean(name));
  } catch {
    // Capability listing is best-effort; the version check already proved the binary works.
  }

  return {
    name: 'ffmpeg',
    available: true,
    version: parseVersion(version.stdout),
    path: binary,
    detail: version.stdout.split('\n')[0]?.trim() ?? '',
    encoders,
    filters,
  };
}

export async function inspectFfprobe(options: MediaToolOptions = {}): Promise<MediaToolInfo> {
  const binary = options.ffprobePath ?? process.env.FFPROBE_PATH ?? 'ffprobe';
  const timeoutMs = options.timeoutMs ?? 15_000;
  const version = await run(binary, ['-version'], timeoutMs);
  return {
    name: 'ffprobe',
    available: true,
    version: parseVersion(version.stdout),
    path: binary,
    detail: version.stdout.split('\n')[0]?.trim() ?? '',
    encoders: [],
    filters: [],
  };
}

/** Inspect a media file with ffprobe. Throws MediaToolError if the file cannot be read. */
export async function inspectMedia(filePath: string, options: MediaToolOptions = {}): Promise<MediaInfo> {
  if (!existsSync(filePath)) {
    throw new MediaToolError('ffprobe', `File does not exist: ${filePath}`, null, '');
  }
  const binary = options.ffprobePath ?? process.env.FFPROBE_PATH ?? 'ffprobe';
  const { stdout } = await run(
    binary,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    options.timeoutMs ?? 30_000,
  );

  const parsed = JSON.parse(stdout) as {
    format?: { format_name?: string; duration?: string; size?: string; bit_rate?: string };
    streams?: Array<Record<string, unknown>>;
  };

  const toNumber = (value: unknown): number | undefined => {
    const num = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN;
    return Number.isFinite(num) ? num : undefined;
  };

  const streams: ProbeStream[] = (parsed.streams ?? []).map((stream, index) => {
    const codecType = String(stream.codec_type ?? 'unknown');
    const rate = typeof stream.r_frame_rate === 'string' ? stream.r_frame_rate.split('/') : [];
    const numeric = rate.length === 2 ? Number(rate[0]) / Number(rate[1]) : undefined;
    return {
      index: typeof stream.index === 'number' ? stream.index : index,
      codecType: (['video', 'audio', 'subtitle', 'data'].includes(codecType)
        ? codecType
        : 'unknown') as ProbeStream['codecType'],
      codecName: typeof stream.codec_name === 'string' ? stream.codec_name : null,
      width: toNumber(stream.width),
      height: toNumber(stream.height),
      frameRate: numeric && Number.isFinite(numeric) ? Math.round(numeric * 1000) / 1000 : undefined,
      sampleRate: toNumber(stream.sample_rate),
      channels: toNumber(stream.channels),
      durationSeconds: toNumber(stream.duration),
    };
  });

  return {
    path: filePath,
    formatName: parsed.format?.format_name ?? null,
    durationSeconds: toNumber(parsed.format?.duration) ?? null,
    sizeBytes: toNumber(parsed.format?.size) ?? null,
    bitRate: toNumber(parsed.format?.bit_rate) ?? null,
    streams,
  };
}
