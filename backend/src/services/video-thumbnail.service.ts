/**
 * Preview frames for rendered videos (post Phase 6).
 *
 * A thumbnail is a frame pulled out of the finished MP4 by FFmpeg - never a separately drawn
 * card - so the library shows what the file actually contains. Extraction is best effort: a
 * thumbnail that cannot be produced must not fail a render whose file was really written.
 */

import { mkdir, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createChildLogger } from '../lib/logger.js';
import { runFfmpeg } from './video-render.service.js';

const logger = createChildLogger('thumbnail');

/** Stored preview width in pixels. The library shows it in a card, so 640 is plenty. */
export const THUMBNAIL_WIDTH = 640;

export interface ThumbnailResult {
  /** Absolute path of the JPEG that was written, or null when nothing could be extracted. */
  path: string | null;
  /** Where in the video the frame was taken from, in seconds. */
  atSeconds: number | null;
  /** Why extraction failed, or null on success. */
  error: string | null;
}

/**
 * Which second of the video to grab.
 *
 * One second in is past the opening cross-fade on any normal promo; clips shorter than four
 * seconds use their quarter mark instead so the frame is never the black first frame.
 */
export function thumbnailTimestamp(durationSeconds: number | null): number {
  if (durationSeconds === null || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return 1;
  }
  return Math.round(Math.min(1, Math.max(0.1, durationSeconds / 4)) * 100) / 100;
}

/** Extract one frame from a rendered video and write it as a JPEG. */
export async function extractVideoThumbnail(input: {
  videoPath: string;
  outputPath: string;
  durationSeconds: number | null;
  timeoutMs?: number;
}): Promise<ThumbnailResult> {
  const atSeconds = thumbnailTimestamp(input.durationSeconds);

  try {
    await mkdir(dirname(input.outputPath), { recursive: true });

    const result = await runFfmpeg(
      [
        '-y',
        '-hide_banner',
        // Seek before the input so one frame does not cost a full decode of the file.
        '-ss',
        String(atSeconds),
        '-i',
        input.videoPath,
        '-frames:v',
        '1',
        '-vf',
        `scale=${THUMBNAIL_WIDTH}:-2`,
        '-q:v',
        '4',
        input.outputPath,
      ],
      input.timeoutMs ?? 60_000,
    );

    if (!result.ok) {
      const error = result.stderr.slice(-400).trim() || 'ffmpeg exited without writing a frame';
      logger.warn({ videoPath: input.videoPath, atSeconds, error }, 'thumbnail could not be extracted');
      return { path: null, atSeconds, error };
    }

    const info = await stat(input.outputPath);
    if (info.size === 0) {
      const error = 'ffmpeg wrote an empty thumbnail';
      logger.warn({ videoPath: input.videoPath, atSeconds, error }, 'thumbnail could not be extracted');
      return { path: null, atSeconds, error };
    }

    logger.info(
      { videoPath: input.videoPath, thumbnailPath: input.outputPath, atSeconds, sizeBytes: info.size },
      'thumbnail extracted',
    );
    return { path: input.outputPath, atSeconds, error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn({ videoPath: input.videoPath, err: message }, 'thumbnail could not be extracted');
    return { path: null, atSeconds, error: message };
  }
}
