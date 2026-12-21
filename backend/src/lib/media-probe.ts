/**
 * Minimal ffprobe wrapper for the backend (Phase 4).
 *
 * The backend deliberately does not depend on the `video-engine` workspace - it is a separate
 * package with its own `rootDir`. Phase 4 only needs to answer two questions about a produced
 * file: "how long is it?" and "what sample rate is it?". Rendering belongs to Phase 5 and to
 * the video engine.
 */

import { spawn } from 'node:child_process';
import { getEnv } from '../config/env.js';

export interface AudioProbe {
  durationSeconds: number | null;
  sampleRate: number | null;
  channels: number | null;
  codec: string | null;
}

/** Run ffprobe and parse its JSON. Throws with the real stderr when it fails. */
export function probeAudio(filePath: string, timeoutMs = 30_000): Promise<AudioProbe> {
  const binary = getEnv().FFPROBE_PATH;

  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      binary,
      [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        filePath,
      ],
      { windowsHide: true },
    );

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error(`ffprobe timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on('error', (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`ffprobe could not start: ${error.message}`));
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`ffprobe exited with ${code}: ${stderr.slice(0, 300).trim()}`));
        return;
      }
      try {
        const parsed = JSON.parse(stdout) as {
          format?: { duration?: string };
          streams?: Array<{
            codec_type?: string;
            codec_name?: string;
            sample_rate?: string;
            channels?: number;
            duration?: string;
          }>;
        };
        const audio = (parsed.streams ?? []).find((stream) => stream.codec_type === 'audio');
        const duration = Number(parsed.format?.duration ?? audio?.duration);
        resolvePromise({
          durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : null,
          sampleRate: audio?.sample_rate ? Number(audio.sample_rate) : null,
          channels: typeof audio?.channels === 'number' ? audio.channels : null,
          codec: audio?.codec_name ?? null,
        });
      } catch (error) {
        reject(new Error(`ffprobe returned unparseable JSON: ${error instanceof Error ? error.message : String(error)}`));
      }
    });
  });
}
