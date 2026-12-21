/**
 * Phase 6 - measured quality validation for rendered videos.
 *
 * The renderer already writes the numbers FFmpeg reported while encoding. This service reads the
 * finished file back and asks independent questions of it:
 *
 *  - is the resolution the one the aspect ratio promised?
 *  - is the duration the one the storyboard promised (i.e. was the video truncated)?
 *  - is there an audio track, and is it actually audible rather than a silent one?
 *  - does the narration fit the picture?
 *  - are there black stretches where no scene rendered?
 *
 * Every verdict carries the measurement behind it. A check that cannot be measured says so and
 * never passes by default.
 */

import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import {
  ASPECT_RATIO_DIMENSIONS,
  type AspectRatio,
  type QualityCheck,
  type QualityStatus,
  type VideoQualityReport,
} from '@promoai/shared';
import { getEnv } from '../config/env.js';
import { createChildLogger } from '../lib/logger.js';

const logger = createChildLogger('video-quality');

export const QUALITY_PROVIDER = 'ffprobe+ffmpeg';

/** A track quieter than this across the whole file is treated as silent. */
export const SILENT_MEAN_VOLUME_DB = -50;

/** Duration differences within this many seconds are rounding, not defects. */
export const DURATION_TOLERANCE_SECONDS = 1;

/** Beyond this fraction of the expected duration, the render is wrong rather than drifting. */
export const DURATION_FAIL_FRACTION = 0.15;

/** How much of the timeline may be black before it stops being a stylistic choice. */
export const BLACK_FRAME_WARN_FRACTION = 0.2;

/** Frames at most this different from the requested rate are fine. */
export const FPS_TOLERANCE = 0.5;

export interface ToolResult {
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Run an external tool, capturing both streams in full (bounded) rather than only the tail. */
export function runTool(binary: string, args: string[], timeoutMs = 300_000): Promise<ToolResult> {
  return new Promise((resolvePromise) => {
    const child = spawn(binary, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      resolvePromise({ ok: false, code: null, stdout, stderr: `${stderr}\n${binary} timed out after ${timeoutMs}ms` });
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout = (stdout + chunk.toString()).slice(-400_000);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-400_000);
    });
    child.on('error', (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise({ ok: false, code: null, stdout, stderr: error.message });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise({ ok: code === 0, code, stdout, stderr });
    });
  });
}

/** `30000/1001` -> 29.97. A broken or zero denominator yields null instead of Infinity. */
export function parseFrameRate(value: string | undefined | null): number | null {
  if (!value) return null;
  const [numerator, denominator] = value.split('/');
  const top = Number(numerator);
  const bottom = denominator === undefined ? 1 : Number(denominator);
  if (!Number.isFinite(top) || !Number.isFinite(bottom) || bottom === 0 || top <= 0) return null;
  return Math.round((top / bottom) * 1000) / 1000;
}

/** Extract the reported levels from FFmpeg's `volumedetect` output. */
export function parseVolumeDetect(stderr: string): { meanVolumeDb: number | null; maxVolumeDb: number | null } {
  const mean = /mean_volume:\s*(-?[\d.]+)\s*dB/.exec(stderr);
  const max = /max_volume:\s*(-?[\d.]+)\s*dB/.exec(stderr);
  return {
    meanVolumeDb: mean?.[1] !== undefined ? Number(mean[1]) : null,
    maxVolumeDb: max?.[1] !== undefined ? Number(max[1]) : null,
  };
}

/** Extract black stretches from FFmpeg's `blackdetect` output. */
export function parseBlackDetect(
  stderr: string,
): Array<{ startSeconds: number; endSeconds: number; durationSeconds: number }> {
  const pattern = /black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)\s+black_duration:\s*([\d.]+)/g;
  const intervals: Array<{ startSeconds: number; endSeconds: number; durationSeconds: number }> = [];
  for (const match of stderr.matchAll(pattern)) {
    const start = Number(match[1]);
    const end = Number(match[2]);
    const duration = Number(match[3]);
    if (Number.isFinite(start) && Number.isFinite(end) && Number.isFinite(duration)) {
      intervals.push({ startSeconds: start, endSeconds: end, durationSeconds: duration });
    }
  }
  return intervals;
}

export interface VideoFacts {
  sizeBytes: number;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  videoCodec: string | null;
  pixelFormat: string | null;
  hasAudio: boolean;
  audioCodec: string | null;
  meanVolumeDb: number | null;
  maxVolumeDb: number | null;
  blackIntervals: Array<{ startSeconds: number; endSeconds: number; durationSeconds: number }>;
  /** False when a tool failed, so the grader can report "not measured" instead of "fine". */
  audioMeasured: boolean;
  blackFramesMeasured: boolean;
}

export interface QualityExpectations {
  aspectRatio: AspectRatio;
  expectedFps: number;
  /** What the storyboard should add up to, transitions included. Null disables the check. */
  plannedDurationSeconds: number | null;
  /** Measured narration length. Null means no narration was muxed. */
  narrationDurationSeconds: number | null;
  /** True when the render was supposed to carry narration. */
  narrationExpected: boolean;
  render?: VideoQualityReport['render'];
}

function check(
  id: string,
  label: string,
  status: QualityStatus,
  detail: string,
  measured?: QualityCheck['measured'],
): QualityCheck {
  return measured ? { id, label, status, detail, measured } : { id, label, status, detail };
}

/** Worst status wins: a single FAIL fails the report, one WARN warns it. */
export function worstStatus(checks: QualityCheck[]): QualityStatus {
  if (checks.some((entry) => entry.status === 'FAIL')) return 'FAIL';
  if (checks.some((entry) => entry.status === 'WARN')) return 'WARN';
  return 'PASS';
}

/** Turn the measurements into a verdict. Pure, so the rules can be unit-tested. */
export function gradeVideo(facts: VideoFacts, expectations: QualityExpectations): VideoQualityReport {
  const checks: QualityCheck[] = [];
  const expected = ASPECT_RATIO_DIMENSIONS[expectations.aspectRatio];

  // 1. A file that is empty or unreadable invalidates everything else.
  checks.push(
    facts.sizeBytes > 0
      ? check('file', 'File', 'PASS', `${facts.sizeBytes} bytes written and readable`, {
          sizeBytes: facts.sizeBytes,
        })
      : check('file', 'File', 'FAIL', 'The file is empty', { sizeBytes: facts.sizeBytes }),
  );

  // 2. Resolution must be exactly what the aspect ratio promises.
  const resolutionOk = facts.width === expected.width && facts.height === expected.height;
  checks.push(
    check(
      'resolution',
      'Resolution',
      resolutionOk ? 'PASS' : 'FAIL',
      `${facts.width ?? '?'}x${facts.height ?? '?'} (expected ${expected.width}x${expected.height} for ${expectations.aspectRatio})`,
      { width: facts.width, height: facts.height, expectedWidth: expected.width, expectedHeight: expected.height },
    ),
  );

  // 3. Frame rate.
  if (facts.fps === null) {
    checks.push(check('frame-rate', 'Frame rate', 'WARN', 'The frame rate could not be read from the file'));
  } else {
    const drift = Math.abs(facts.fps - expectations.expectedFps);
    checks.push(
      check(
        'frame-rate',
        'Frame rate',
        drift <= FPS_TOLERANCE ? 'PASS' : 'WARN',
        `${facts.fps} fps (requested ${expectations.expectedFps} fps)`,
        { fps: facts.fps, expectedFps: expectations.expectedFps },
      ),
    );
  }

  // 4. Codec: any player must be able to open it, so h264/yuv420p is the bar.
  if (!facts.videoCodec) {
    checks.push(check('codec', 'Codec', 'FAIL', 'No video stream was found in the file'));
  } else {
    const codecOk = facts.videoCodec === 'h264';
    const pixelOk = facts.pixelFormat === 'yuv420p';
    checks.push(
      check(
        'codec',
        'Codec',
        !codecOk ? 'FAIL' : pixelOk ? 'PASS' : 'WARN',
        `${facts.videoCodec} / ${facts.pixelFormat ?? 'unknown pixel format'} (expected h264 / yuv420p)`,
        { videoCodec: facts.videoCodec, pixelFormat: facts.pixelFormat },
      ),
    );
  }

  // 5. Duration: the surest signal that a render was truncated or dropped frames.
  if (expectations.plannedDurationSeconds === null || facts.durationSeconds === null) {
    checks.push(
      check(
        'duration',
        'Duration',
        'WARN',
        facts.durationSeconds === null
          ? 'The duration could not be measured'
          : 'No expected duration was recorded, so this could not be checked',
      ),
    );
  } else {
    const planned = expectations.plannedDurationSeconds;
    const actual = facts.durationSeconds;
    const diff = Math.abs(actual - planned);
    const failAbove = Math.max(DURATION_TOLERANCE_SECONDS * 2, planned * DURATION_FAIL_FRACTION);
    const status: QualityStatus =
      diff <= DURATION_TOLERANCE_SECONDS ? 'PASS' : diff <= failAbove ? 'WARN' : 'FAIL';
    checks.push(
      check(
        'duration',
        'Duration',
        status,
        `${actual.toFixed(2)}s vs ${planned.toFixed(2)}s planned (${diff.toFixed(2)}s difference)`,
        { durationSeconds: actual, plannedDurationSeconds: planned },
      ),
    );
  }

  // 6. Audio: missing audio when narration was requested is a failure, not a warning.
  if (!expectations.narrationExpected) {
    checks.push(
      check(
        'audio',
        'Audio',
        facts.hasAudio ? 'WARN' : 'PASS',
        facts.hasAudio
          ? 'The file has an audio track although no narration was requested'
          : 'No narration was requested and no audio track was added',
        { hasAudio: facts.hasAudio },
      ),
    );
  } else if (!facts.hasAudio) {
    checks.push(
      check('audio', 'Audio', 'FAIL', 'Narration was requested but the file has no audio track', {
        hasAudio: false,
      }),
    );
  } else if (!facts.audioMeasured || facts.meanVolumeDb === null) {
    checks.push(
      check('audio', 'Audio', 'WARN', 'The audio track exists but its level could not be measured', {
        hasAudio: true,
      }),
    );
  } else {
    const audible = facts.meanVolumeDb > SILENT_MEAN_VOLUME_DB;
    checks.push(
      check(
        'audio',
        'Audio',
        audible ? 'PASS' : 'FAIL',
        audible
          ? `Audio present, mean level ${facts.meanVolumeDb.toFixed(1)} dB`
          : `Audio track is silent (mean level ${facts.meanVolumeDb.toFixed(1)} dB, threshold ${SILENT_MEAN_VOLUME_DB} dB)`,
        { hasAudio: true, meanVolumeDb: facts.meanVolumeDb, maxVolumeDb: facts.maxVolumeDb },
      ),
    );
  }

  // 7. Narration sync: the renderer reports drift rather than hiding it, so measure it here too.
  if (expectations.narrationDurationSeconds !== null && facts.durationSeconds !== null) {
    const narration = expectations.narrationDurationSeconds;
    const diff = Math.abs(facts.durationSeconds - narration);
    const status: QualityStatus = diff <= 1.5 ? 'PASS' : diff <= Math.max(3, narration * 0.3) ? 'WARN' : 'FAIL';
    checks.push(
      check(
        'narration-sync',
        'Narration sync',
        status,
        `Video ${facts.durationSeconds.toFixed(1)}s vs narration ${narration.toFixed(1)}s (${diff.toFixed(1)}s drift)`,
        { videoSeconds: facts.durationSeconds, narrationSeconds: narration },
      ),
    );
  }

  // 8. Black stretches: a scene that rendered nothing shows up here.
  if (!facts.blackFramesMeasured) {
    checks.push(check('black-frames', 'Black frames', 'WARN', 'Black-frame detection could not run on this file'));
  } else if (facts.durationSeconds === null || facts.durationSeconds <= 0) {
    checks.push(check('black-frames', 'Black frames', 'WARN', 'Black frames could not be compared to a duration'));
  } else {
    const blackSeconds = facts.blackIntervals.reduce((sum, interval) => sum + interval.durationSeconds, 0);
    const fraction = blackSeconds / facts.durationSeconds;
    const status: QualityStatus = fraction === 0 ? 'PASS' : fraction < BLACK_FRAME_WARN_FRACTION ? 'WARN' : 'FAIL';
    checks.push(
      check(
        'black-frames',
        'Black frames',
        status,
        fraction === 0
          ? 'No black stretch of 0.5s or longer was found'
          : `${blackSeconds.toFixed(2)}s of black across ${facts.blackIntervals.length} stretch(es), ${(fraction * 100).toFixed(1)}% of the video`,
        { blackSeconds, blackFraction: Math.round(fraction * 1000) / 1000, intervals: facts.blackIntervals.length },
      ),
    );
  }

  const warnings = checks
    .filter((entry) => entry.status !== 'PASS')
    .map((entry) => `${entry.label}: ${entry.detail}`);

  return {
    status: worstStatus(checks),
    checkedAt: new Date().toISOString(),
    provider: QUALITY_PROVIDER,
    checks,
    warnings,
    ...(expectations.render ? { render: expectations.render } : {}),
  };
}

/** Read the streams out of the finished file. Throws only when ffprobe itself cannot run. */
export async function probeVideoFacts(filePath: string): Promise<{
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  videoCodec: string | null;
  pixelFormat: string | null;
  hasAudio: boolean;
  audioCodec: string | null;
  sizeBytes: number;
}> {
  const info = await stat(filePath);
  const result = await runTool(getEnv().FFPROBE_PATH, [
    '-v',
    'error',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    filePath,
  ]);

  if (!result.ok) {
    throw new Error(`ffprobe could not read ${filePath}: ${result.stderr.slice(-300).trim() || `exit ${result.code}`}`);
  }

  const parsed = JSON.parse(result.stdout) as {
    format?: { duration?: string; size?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      pix_fmt?: string;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      duration?: string;
    }>;
  };

  const video = (parsed.streams ?? []).find((stream) => stream.codec_type === 'video');
  const audio = (parsed.streams ?? []).find((stream) => stream.codec_type === 'audio');
  const duration = Number(parsed.format?.duration ?? video?.duration);

  return {
    durationSeconds: Number.isFinite(duration) && duration > 0 ? Math.round(duration * 1000) / 1000 : null,
    width: typeof video?.width === 'number' ? video.width : null,
    height: typeof video?.height === 'number' ? video.height : null,
    fps: parseFrameRate(video?.avg_frame_rate ?? video?.r_frame_rate),
    videoCodec: video?.codec_name ?? null,
    pixelFormat: video?.pix_fmt ?? null,
    hasAudio: Boolean(audio),
    audioCodec: audio?.codec_name ?? null,
    sizeBytes: info.size,
  };
}

/**
 * Measure the file and grade it. Tool failures degrade the affected check to WARN; they never
 * silently turn into a PASS.
 */
export async function inspectVideo(input: {
  filePath: string;
  expectations: QualityExpectations;
}): Promise<VideoQualityReport> {
  const facts: VideoFacts = {
    ...(await probeVideoFacts(input.filePath)),
    meanVolumeDb: null,
    maxVolumeDb: null,
    blackIntervals: [],
    audioMeasured: false,
    blackFramesMeasured: false,
  };

  if (facts.hasAudio) {
    const volume = await runTool(getEnv().FFMPEG_PATH, [
      '-hide_banner',
      '-nostdin',
      '-i',
      input.filePath,
      '-map',
      '0:a:0',
      '-af',
      'volumedetect',
      '-f',
      'null',
      '-',
    ]);
    if (volume.ok) {
      const levels = parseVolumeDetect(volume.stderr);
      facts.meanVolumeDb = levels.meanVolumeDb;
      facts.maxVolumeDb = levels.maxVolumeDb;
      facts.audioMeasured = levels.meanVolumeDb !== null;
    } else {
      logger.warn({ err: volume.stderr.slice(-300) }, 'volumedetect failed');
    }
  }

  const black = await runTool(getEnv().FFMPEG_PATH, [
    '-hide_banner',
    '-nostdin',
    '-i',
    input.filePath,
    '-an',
    '-vf',
    'blackdetect=d=0.5:pix_th=0.10',
    '-f',
    'null',
    '-',
  ]);
  if (black.ok) {
    facts.blackIntervals = parseBlackDetect(black.stderr);
    facts.blackFramesMeasured = true;
  } else {
    logger.warn({ err: black.stderr.slice(-300) }, 'blackdetect failed');
  }

  const report = gradeVideo(facts, input.expectations);
  logger.info(
    { status: report.status, checks: report.checks.length, filePath: input.filePath },
    'video quality measured',
  );
  return report;
}
