/**
 * Real video rendering (Phase 5).
 *
 * What this does — and deliberately does not do.
 *
 * It renders each storyboard scene as a real video clip: a generated gradient background with
 * the scene's on-screen text and a caption, timed to the scene's duration, then concatenated
 * with cross-fades and muxed against the measured narration audio. The result is a genuine,
 * playable MP4.
 *
 * It does NOT use a diffusion video model (Wan/HunyuanVideo/ComfyUI). Those require a CUDA GPU
 * that this host does not have, so AI-generated footage remains unavailable and is reported as
 * such by the video adapter. This renderer is a deterministic compositor, not a generated
 * video - and the API labels its output accordingly so nobody confuses the two.
 */

import { spawn } from 'node:child_process';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import {
  ASPECT_RATIO_DIMENSIONS,
  cuesToSrt,
  type AspectRatio,
  type ScenePlan,
  type SubtitleCue,
} from '@promoai/shared';
import { getEnv } from '../config/env.js';
import { createChildLogger } from '../lib/logger.js';
import { probeAudio } from '../lib/media-probe.js';

const logger = createChildLogger('render');

/** Cross-fade length between two scenes, in seconds. */
export const DEFAULT_TRANSITION_SECONDS = 0.5;

/** xfade transitions this renderer will emit. Anything unknown falls back to `fade`. */
const XFADE_NAMES = [
  'fade',
  'dissolve',
  'wipeleft',
  'wiperight',
  'wipeup',
  'wipedown',
  'slideleft',
  'slideright',
  'circleopen',
  'zoomin',
] as const;
export type XfadeName = (typeof XFADE_NAMES)[number];

/** Subtitle styling for libass. Fontsize is in script units and scales with the video. */
const SUBTITLE_STYLE =
  'FontName=Segoe UI,Fontsize=22,PrimaryColour=&H00FFFFFF,OutlineColour=&H90000000,' +
  'BorderStyle=1,Outline=2,Shadow=0,MarginV=48,Alignment=2';

/** How the dialogue ended up in the rendered file. Reported so nothing is assumed. */
export type SubtitleStatus = 'burned' | 'disabled' | 'no-dialogue' | 'unavailable';

/** Fonts that ship with Windows. drawtext needs an explicit file. */
const FONT_CANDIDATES = [
  'C:/Windows/Fonts/segoeuib.ttf',
  'C:/Windows/Fonts/arialbd.ttf',
  'C:/Windows/Fonts/arial.ttf',
  'C:/Windows/Fonts/segoeui.ttf',
];

/** A restrained palette so consecutive scenes are visually distinct but coherent. */
const PALETTE = [
  { from: '0x1e1b4b', to: '0x312e81', accent: '0xa5b4fc' },
  { from: '0x0f172a', to: '0x1e3a8a', accent: '0x93c5fd' },
  { from: '0x164e63', to: '0x155e75', accent: '0x67e8f9' },
  { from: '0x3b0764', to: '0x581c87', accent: '0xd8b4fe' },
  { from: '0x422006', to: '0x78350f', accent: '0xfcd34d' },
  { from: '0x052e16', to: '0x14532d', accent: '0x86efac' },
];

export interface FfmpegRunResult {
  ok: boolean;
  code: number | null;
  stderr: string;
}

/** Run ffmpeg, capturing stderr (which is where it reports progress and errors). */
export function runFfmpeg(args: string[], timeoutMs = 600_000): Promise<FfmpegRunResult> {
  const binary = getEnv().FFMPEG_PATH;

  return new Promise((resolvePromise) => {
    const child = spawn(binary, args, { windowsHide: true });
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      resolvePromise({ ok: false, code: null, stderr: `ffmpeg timed out after ${timeoutMs}ms` });
    }, timeoutMs);

    child.stderr?.on('data', (chunk: Buffer) => {
      // Keep only the tail; ffmpeg is very chatty and we only need the failure reason.
      stderr = (stderr + chunk.toString()).slice(-8000);
    });
    child.on('error', (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise({ ok: false, code: null, stderr: error.message });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise({ ok: code === 0, code, stderr });
    });
  });
}

/** Escape a string for FFmpeg's drawtext `text=` option. */
export function escapeDrawText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%')
    .replace(/\r?\n/g, ' ');
}

/**
 * Wrap text to a column width using drawtext's own newline escape, so long dialogue does not
 * run off screen. drawtext has no word wrap, so this has to happen here.
 */
export function wrapText(text: string, maxCharsPerLine: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (current.length === 0) {
      current = word;
    } else if (current.length + 1 + word.length <= maxCharsPerLine) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Find a usable bold font file. Returns null when none of the candidates exist. */
export async function pickFont(): Promise<string | null> {
  for (const candidate of FONT_CANDIDATES) {
    if (process.platform === 'win32') {
      try {
        const info = await stat(candidate);
        if (info.isFile()) return candidate;
      } catch {
        // try the next candidate
      }
    }
  }
  return null;
}

function paletteFor(index: number) {
  return PALETTE[index % PALETTE.length]!;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Escape a path for use inside an FFmpeg filtergraph value (colons and quotes matter). */
export function escapeFilterPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

export interface TransitionSpec {
  name: XfadeName;
  /** A hard cut, expressed as a single-frame cross-fade so the chain stays uniform. */
  isCut: boolean;
}

/**
 * Map the storyboard's free-text transition note onto a real xfade transition.
 *
 * The model writes prose ("hard cut", "wipe left", "slow zoom"), not filter names, so this is
 * a keyword mapping with a `fade` default rather than a lookup that could silently produce an
 * invalid filtergraph.
 */
export function transitionForScene(scene: ScenePlan | undefined): TransitionSpec {
  const raw = (scene?.transition ?? '').toLowerCase().trim();
  if (!raw) return { name: 'fade', isCut: false };
  if (/\b(cut|none|hard)\b/.test(raw)) return { name: 'fade', isCut: true };
  if (/\b(left|back)\b/.test(raw)) return { name: 'wipeleft', isCut: false };
  if (/\bright\b/.test(raw)) return { name: 'wiperight', isCut: false };
  if (/\b(up|top|rise)\b/.test(raw)) return { name: 'wipeup', isCut: false };
  if (/\b(down|bottom|fall)\b/.test(raw)) return { name: 'wipedown', isCut: false };
  if (/zoomo?|punch|scale/.test(raw)) return { name: 'zoomin', isCut: false };
  if (/slide/.test(raw)) return { name: 'slideleft', isCut: false };
  if (/circle|iris|reveal/.test(raw)) return { name: 'circleopen', isCut: false };
  if (/dissolve|blur|soft|cross/.test(raw)) return { name: 'dissolve', isCut: false };
  return { name: 'fade', isCut: false };
}

export interface XfadeChain {
  /** filter_complex fragments joining every scene clip into one stream */
  filters: string[];
  /** output pad of the joined stream, e.g. `[vx2]` */
  outputLabel: string;
  /** actual cross-fade length per boundary (shortened on very short scenes) */
  boundarySeconds: number[];
  /** visible interval of each scene on the final timeline */
  sceneWindows: Array<{ startSeconds: number; endSeconds: number }>;
  totalDurationSeconds: number;
}

/**
 * Plan the cross-fade chain across the scene clips.
 *
 * `xfade` shortens the timeline by one transition per boundary, so the offsets have to be
 * accumulated: offset(k) = (length of the chain so far) - (length of that cross-fade).
 */
export function planXfadeChain(input: {
  sceneDurations: number[];
  transitions: TransitionSpec[];
  fps: number;
  transitionSeconds?: number;
}): XfadeChain {
  const durations = input.sceneDurations;
  if (durations.length === 0) throw new Error('A transition chain needs at least one scene');

  const fps = input.fps > 0 ? input.fps : 30;
  const preferred = input.transitionSeconds ?? DEFAULT_TRANSITION_SECONDS;
  /**
   * Two frames is the real floor: a one-frame `xfade` makes FFmpeg drop every frame after the
   * transition, which silently truncated an 8.9 s render to 3.1 s during verification.
   */
  const minimumFade = 2 / fps;

  if (durations.length === 1) {
    const only = round(durations[0]!);
    return {
      filters: [],
      outputLabel: '[0:v]',
      boundarySeconds: [],
      sceneWindows: [{ startSeconds: 0, endSeconds: only }],
      totalDurationSeconds: only,
    };
  }

  const filters: string[] = [];
  const boundarySeconds: number[] = [];
  const offsets: number[] = [];
  let chainEnd = durations[0]!;
  let label = '[0:v]';

  for (let index = 0; index < durations.length - 1; index += 1) {
    const outgoing = durations[index]!;
    const incoming = durations[index + 1]!;
    const spec = input.transitions[index] ?? { name: 'fade' as XfadeName, isCut: false };

    // A cross-fade can never be longer than half of either scene, and never shorter than two frames.
    const ceiling = Math.max(Math.min(outgoing, incoming) / 2, minimumFade);
    const requested = spec.isCut ? minimumFade : preferred;
    const fade = round(Math.min(Math.max(requested, minimumFade), ceiling));

    const offset = round(chainEnd - fade);
    const output = `vx${index + 1}`;
    filters.push(
      `${label}[${index + 1}:v]xfade=transition=${spec.name}:duration=${fade}:offset=${offset}[${output}]`,
    );

    offsets.push(offset);
    boundarySeconds.push(fade);
    label = `[${output}]`;
    chainEnd = offset + incoming;
  }

  const sceneWindows = durations.map((_, index) => {
    const start = index === 0 ? 0 : offsets[index - 1]!;
    const end = index === durations.length - 1 ? chainEnd : offsets[index]! + boundarySeconds[index]!;
    return { startSeconds: round(start), endSeconds: round(end) };
  });

  return {
    filters,
    outputLabel: label,
    boundarySeconds,
    sceneWindows,
    totalDurationSeconds: round(chainEnd),
  };
}

/** A scene shorter than this cannot be read on screen; fitting never goes below it. */
export const MIN_SCENE_SECONDS = 0.5;

/** Stretching beyond this means the storyboard disagrees with the script; worth saying so. */
export const LARGE_STRETCH_FACTOR = 2.5;

/**
 * Stretch the scene durations so the picture lasts as long as the narration.
 *
 * The mux step pads audio with `apad` and stops at `-shortest`, which is correct when the
 * narration is *shorter* than the picture (silence fills the gap) but silently throws away the
 * tail of the speech when it is *longer*. A 25.0 s narration against a 13.0 s timeline lost 12 s
 * of speech while every other quality check still passed.
 *
 * So the timeline is fitted to the audio instead: scale every scene by the same factor, which
 * preserves the storyboard's relative pacing, and re-plan the cross-fade chain until the visible
 * length matches the narration. Only ever scales *up* - compressing scenes would squeeze the
 * on-screen text, and `apad` already handles the shorter-narration case honestly.
 *
 * Pure, so the arithmetic is unit-testable without invoking FFmpeg.
 */
export function fitSceneDurationsToNarration(input: {
  sceneDurations: number[];
  narrationSeconds: number;
  transitions: TransitionSpec[];
  fps: number;
  transitionSeconds?: number;
}): {
  sceneDurations: number[];
  chain: XfadeChain;
  /** Factor applied to the storyboard's own durations. 1 means it already fitted. */
  scale: number;
  /** True when the narration is shorter than the picture and silence will be padded. */
  paddedSilenceSeconds: number;
} {
  const plan = (durations: number[]) =>
    planXfadeChain({
      sceneDurations: durations,
      transitions: input.transitions,
      fps: input.fps,
      transitionSeconds: input.transitionSeconds,
    });

  const original = input.sceneDurations.map((value) => round(Math.max(value, MIN_SCENE_SECONDS)));
  const originalChain = plan(original);
  const target = input.narrationSeconds;

  // Longer narration: grow the timeline until it covers the speech.
  if (!(target > originalChain.totalDurationSeconds) || original.length === 0) {
    return {
      sceneDurations: original,
      chain: originalChain,
      scale: 1,
      paddedSilenceSeconds: Math.max(0, round(originalChain.totalDurationSeconds - target)),
    };
  }

  let durations = original;
  let chain = originalChain;

  // The chain is only piecewise linear in the durations (cross-fades get clamped on short
  // scenes), so scale-and-remeasure converges in a couple of passes rather than exactly one.
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const shortfall = target - chain.totalDurationSeconds;
    if (Math.abs(shortfall) <= 0.02) break;
    const factor = target / chain.totalDurationSeconds;
    durations = durations.map((value) => round(Math.max(value * factor, MIN_SCENE_SECONDS)));
    chain = plan(durations);
  }

  const scale = round(Math.max(...durations) / Math.max(...original));

  return { sceneDurations: durations, chain, scale, paddedSilenceSeconds: 0 };
}

/**
 * One subtitle cue per scene, spanning the time that scene is actually on screen.
 *
 * Cues start once the incoming cross-fade has finished and end when the outgoing one begins,
 * so the dialogue never trails over the scene it does not belong to.
 */
export function planSubtitleCues(scenes: ScenePlan[], chain: XfadeChain): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  scenes.forEach((scene, index) => {
    const text = scene.dialogue.replace(/\s+/g, ' ').trim();
    const window = chain.sceneWindows[index];
    if (!text || !window) return;

    const startSeconds = index === 0 ? 0 : (chain.sceneWindows[index - 1]?.endSeconds ?? window.startSeconds);
    const endSeconds = window.endSeconds;
    // Anything under a third of a second cannot be read; better no cue than a flash.
    if (endSeconds - startSeconds < 0.34) return;
    cues.push({ startSeconds, endSeconds, text });
  });
  return cues;
}

export interface JoinPlan {
  args: string[];
  chain: XfadeChain;
}

/**
 * Build the ffmpeg arguments that join the scene clips with cross-fades and — when a subtitle
 * file is supplied — burn the dialogue in during the same pass.
 */
export function planJoinArgs(input: {
  clipPaths: string[];
  sceneDurations: number[];
  transitions: TransitionSpec[];
  fps: number;
  subtitlesPath: string | null;
  outputPath: string;
  transitionSeconds?: number;
}): JoinPlan {
  const chain = planXfadeChain({
    sceneDurations: input.sceneDurations,
    transitions: input.transitions,
    fps: input.fps,
    transitionSeconds: input.transitionSeconds,
  });

  const filters = [...chain.filters];
  let label = chain.outputLabel;

  if (input.subtitlesPath) {
    filters.push(
      `${label}subtitles=filename='${escapeFilterPath(input.subtitlesPath)}':force_style='${SUBTITLE_STYLE}'[vsub]`,
    );
    label = '[vsub]';
  }
  if (filters.length === 0) {
    // A single scene with no subtitles still needs one explicit output pad.
    filters.push(`${label}format=yuv420p[vout]`);
    label = '[vout]';
  }

  const args: string[] = ['-y', '-hide_banner'];
  for (const clip of input.clipPaths) args.push('-i', clip);
  args.push('-filter_complex', filters.join(';'));
  args.push('-map', label);
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p');
  args.push('-r', String(input.fps));
  args.push('-an');
  args.push(input.outputPath);
  return { args, chain };
}

/**
 * Build the ffmpeg arguments for ONE scene: a gradient clip of the given size/duration with the
 * scene's on-screen text and a caption burned in.
 */
export function planSceneArgs(input: {
  scene: ScenePlan;
  index: number;
  width: number;
  height: number;
  fps: number;
  outputPath: string;
  fontFile: string | null;
  /**
   * Draw the dialogue as a corner caption. Turned off when the dialogue is burned in as a
   * subtitle track instead, so the two do not overlap on screen.
   */
  drawDialogueCaption?: boolean;
}): string[] {
  const { scene, index, width, height, fps, outputPath, fontFile } = input;
  const drawDialogueCaption = input.drawDialogueCaption ?? true;
  const palette = paletteFor(index);
  const args: string[] = ['-y', '-hide_banner', '-f', 'lavfi'];

  // A smooth diagonal gradient, generated by FFmpeg itself (no image assets needed).
  args.push('-i', `gradients=s=${width}x${height}:c0=${palette.from}:c1=${palette.to}:x0=0:y0=0:x1=${width}:y1=${height}:d=${scene.durationSeconds}:r=${fps}`);

  const filters: string[] = [];

  if (fontFile) {
    const baseSize = Math.round(Math.min(width, height) * 0.062);
    const captionSize = Math.round(Math.min(width, height) * 0.034);
    const font = escapeDrawText(fontFile);

    // On-screen text: the short overlay copy, wrapped hard.
    if (scene.onScreenText.trim()) {
      const lines = wrapText(scene.onScreenText, Math.max(16, Math.floor(width / (baseSize * 0.55))));
      lines.slice(0, 3).forEach((line, lineIndex) => {
        const text = escapeDrawText(line);
        const y = lineIndex === 0 ? '(h-text_h)/2' : `(h-text_h)/2+${lineIndex * Math.round(baseSize * 1.25)}`;
        filters.push(
          `drawtext=fontfile='${font}':text='${text}':fontcolor=${palette.accent}:fontsize=${baseSize}:x=(w-text_w)/2:y=${y}`,
        );
      });
    }

    // Scene number, bottom-left, so the timeline is legible.
    filters.push(
      `drawtext=fontfile='${font}':text='Scene ${scene.sceneNumber}':fontcolor=white@0.55:fontsize=${captionSize}:x=${Math.round(width * 0.05)}:y=h-${Math.round(height * 0.08)}`,
    );

    // A short caption from the dialogue, unless the dialogue is burned in as subtitles.
    const dialogue = drawDialogueCaption ? scene.dialogue.trim() : '';
    if (dialogue) {
      const captionLines = wrapText(dialogue, Math.max(20, Math.floor(width / (captionSize * 0.52))));
      const shown = captionLines.slice(0, 2);
      shown.forEach((line, lineIndex) => {
        const text = escapeDrawText(line);
        const y = `h-${Math.round(height * 0.08)}-text_h-${(shown.length - 1 - lineIndex) * Math.round(captionSize * 1.3)}`;
        filters.push(
          `drawtext=fontfile='${font}':text='${text}':fontcolor=white@0.85:fontsize=${captionSize}:x=(w-text_w)/2:y=${y}`,
        );
      });
    }
  }

  // Ensure exact duration and a frame rate the concat/xfade stage can rely on.
  filters.push('format=yuv420p');
  args.push('-vf', filters.join(','));
  args.push('-t', String(scene.durationSeconds));
  args.push('-r', String(fps));
  args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23');
  args.push('-an');
  args.push(outputPath);
  return args;
}

export interface RenderInput {
  scenes: ScenePlan[];
  narrationPath: string | null;
  aspectRatio: AspectRatio;
  fps: number;
  outputPath: string;
  workDir: string;
  /** Cross-fade length between scenes, in seconds. 0 still renders a one-frame cut. */
  transitionSeconds?: number;
  /** Burn the scene dialogue in as a subtitle track. Default true. */
  burnSubtitles?: boolean;
}

export interface RenderOutput {
  durationSeconds: number;
  /** Length of the fitted timeline the renderer aimed for (equals the narration when one exists). */
  plannedDurationSeconds: number;
  /** Scene durations actually rendered, after fitting them to the narration. */
  sceneDurations: number[];
  /** Measured narration length, or null when the render had no narration. */
  narrationSeconds: number | null;
  width: number;
  height: number;
  sizeBytes: number;
  /** What actually happened to the dialogue, so the API never implies more than it did. */
  subtitles: SubtitleStatus;
  /** Cross-fade length actually used (0 boundaries => not applicable). */
  transitionSeconds: number;
  /** Non-fatal problems worth surfacing to the user. */
  warnings: string[];
}

/**
 * Render the full video: one clip per scene, joined with cross-fades and burned-in subtitles,
 * then muxed with the narration. Any ffmpeg failure aborts and surfaces the real stderr.
 */
export async function renderStoryboard(input: RenderInput): Promise<RenderOutput> {
  const { width, height } = ASPECT_RATIO_DIMENSIONS[input.aspectRatio];
  await mkdir(input.workDir, { recursive: true });
  await mkdir(dirname(input.outputPath), { recursive: true });

  const fontFile = await pickFont();
  const warnings: string[] = [];
  if (!fontFile) {
    warnings.push('No usable font was found; scene text was not drawn.');
    logger.warn('no usable font found; scenes will render without text');
  }

  const transitionSeconds = input.transitionSeconds ?? DEFAULT_TRANSITION_SECONDS;
  const transitions = input.scenes.map((scene) => transitionForScene(scene));

  // Measure the narration before a single frame is encoded: the timeline has to fit the speech,
  // and the scene durations are an input to both the clip renderer and the subtitle planner.
  let narrationSeconds: number | null = null;
  if (input.narrationPath) {
    const probe = await probeAudio(input.narrationPath);
    if (probe.durationSeconds === null) {
      throw new Error('The narration audio could not be measured; refusing to mux it.');
    }
    narrationSeconds = probe.durationSeconds;
  }

  const fitted = fitSceneDurationsToNarration({
    sceneDurations: input.scenes.map((scene) => scene.durationSeconds),
    narrationSeconds: narrationSeconds ?? 0,
    transitions,
    fps: input.fps,
    transitionSeconds,
  });
  const sceneDurations = fitted.sceneDurations;
  const chain = fitted.chain;

  if (narrationSeconds !== null && fitted.scale > 1.01) {
    warnings.push(
      `Scenes were stretched ${fitted.scale.toFixed(2)}x to fit the ${narrationSeconds.toFixed(1)}s narration ` +
        `(storyboard planned ${(narrationSeconds / fitted.scale).toFixed(1)}s). The whole narration is kept.`,
    );
    if (fitted.scale > LARGE_STRETCH_FACTOR) {
      warnings.push(
        `That is a large stretch: the storyboard's scene durations describe about a third of the spoken script. ` +
          `Regenerating the storyboard would give better pacing than stretching further.`,
      );
    }
  }
  if (fitted.paddedSilenceSeconds > 1.5) {
    warnings.push(
      `The narration is ${fitted.paddedSilenceSeconds.toFixed(1)}s shorter than the picture; ` +
        `the remaining time is silence.`,
    );
  }

  // Scenes are now longer than the storyboard said, so the clips must be rendered at those lengths.
  const renderScenes = input.scenes.map((scene, index) => ({
    ...scene,
    durationSeconds: sceneDurations[index] ?? scene.durationSeconds,
  }));

  const subtitleCues = input.burnSubtitles === false ? [] : planSubtitleCues(renderScenes, chain);
  const subtitlesPath = subtitleCues.length > 0 ? join(input.workDir, 'subtitles.srt') : null;
  if (subtitlesPath) {
    await writeFile(subtitlesPath, cuesToSrt(subtitleCues), 'utf8');
  }

  const clipPaths: string[] = [];
  const joinedPath = join(input.workDir, 'joined.mp4');

  try {
    // 1. Render each scene. The dialogue caption is skipped when subtitles carry it instead.
    for (const [index, scene] of renderScenes.entries()) {
      const clipPath = join(input.workDir, `scene-${scene.sceneNumber}-${index}.mp4`);
      const args = planSceneArgs({
        scene,
        index,
        width,
        height,
        fps: input.fps,
        outputPath: clipPath,
        fontFile,
        drawDialogueCaption: subtitlesPath === null,
      });
      const result = await runFfmpeg(args);
      if (!result.ok) {
        throw new Error(`Scene ${scene.sceneNumber} failed to render: ${result.stderr.slice(-600)}`);
      }
      const info = await stat(clipPath);
      if (info.size === 0) {
        throw new Error(`Scene ${scene.sceneNumber} produced an empty file`);
      }
      clipPaths.push(clipPath);
    }

    // 2. Join the clips with cross-fades and burn the subtitles in the same pass.
    let subtitles: SubtitleStatus = subtitlesPath ? 'burned' : input.burnSubtitles === false ? 'disabled' : 'no-dialogue';
    const joinArgs = planJoinArgs({
      clipPaths,
      sceneDurations,
      transitions,
      fps: input.fps,
      subtitlesPath,
      outputPath: joinedPath,
      transitionSeconds,
    }).args;

    const joinResult = await runFfmpeg(joinArgs);
    if (!joinResult.ok) {
      if (!subtitlesPath) {
        throw new Error(`Joining the scenes failed: ${joinResult.stderr.slice(-600)}`);
      }
      // Subtitles are the optional part: retry without them rather than losing the render,
      // and say so instead of quietly dropping the dialogue.
      logger.warn({ err: joinResult.stderr.slice(-600) }, 'subtitle burn failed; retrying without subtitles');
      const retryArgs = planJoinArgs({
        clipPaths,
        sceneDurations,
        transitions,
        fps: input.fps,
        subtitlesPath: null,
        outputPath: joinedPath,
        transitionSeconds,
      }).args;
      const retryResult = await runFfmpeg(retryArgs);
      if (!retryResult.ok) {
        throw new Error(`Joining the scenes failed: ${joinResult.stderr.slice(-600)}`);
      }
      subtitles = 'unavailable';
      warnings.push(
        'Dialogue subtitles could not be burned in (the FFmpeg build may lack libass); the video has no burned-in captions.',
      );
    }

    // 3. Mux narration (if any) and write the final file.
    if (input.narrationPath) {
      // Already measured above, before the timeline was built to fit it.
      if (narrationSeconds === null) {
        throw new Error('The narration audio could not be measured; refusing to mux it.');
      }

      const muxArgs = [
        '-y',
        '-hide_banner',
        '-i',
        joinedPath,
        '-i',
        input.narrationPath,
        // The timeline was fitted to the narration above, so `apad` only has to top up the
        // shorter-narration case; `-shortest` now stops at the picture, not mid-sentence.
        '-af',
        'apad',
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-shortest',
        input.outputPath,
      ];
      const muxResult = await runFfmpeg(muxArgs);
      if (!muxResult.ok) {
        throw new Error(`Muxing narration failed: ${muxResult.stderr.slice(-600)}`);
      }
    } else {
      // No narration: still produce a real MP4, just without an audio stream.
      const copyArgs = ['-y', '-hide_banner', '-i', joinedPath, '-c', 'copy', input.outputPath];
      const copyResult = await runFfmpeg(copyArgs);
      if (!copyResult.ok) {
        throw new Error(`Finalising the video failed: ${copyResult.stderr.slice(-600)}`);
      }
    }

    // 4. Verify what was actually written.
    const finalInfo = await stat(input.outputPath);
    if (finalInfo.size === 0) throw new Error('The rendered video is empty');

    const probe = await probeMediaFile(input.outputPath);
    logger.info(
      {
        outputPath: input.outputPath,
        durationSeconds: probe.durationSeconds,
        sizeBytes: finalInfo.size,
        subtitles,
        transitionSeconds,
      },
      'video rendered',
    );

    return {
      durationSeconds: probe.durationSeconds ?? chain.totalDurationSeconds,
      // What the timeline aimed for, so callers grade against the fitted plan, not the storyboard.
      plannedDurationSeconds: chain.totalDurationSeconds,
      sceneDurations,
      narrationSeconds,
      width: probe.width ?? width,
      height: probe.height ?? height,
      sizeBytes: finalInfo.size,
      subtitles,
      transitionSeconds,
      warnings,
    };
  } finally {
    // Remove intermediates; keep only the final MP4.
    for (const clip of clipPaths) await unlink(clip).catch(() => undefined);
    await unlink(joinedPath).catch(() => undefined);
    if (subtitlesPath) await unlink(subtitlesPath).catch(() => undefined);
  }
}

/** Probe a rendered video for duration and dimensions. */
async function probeMediaFile(
  filePath: string,
): Promise<{ durationSeconds: number | null; width: number | null; height: number | null }> {
  const binary = getEnv().FFPROBE_PATH;
  return new Promise((resolvePromise) => {
    const child = spawn(
      binary,
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { windowsHide: true },
    );
    let stdout = '';
    let settled = false;
    const finish = (value: { durationSeconds: number | null; width: number | null; height: number | null }) => {
      if (settled) return;
      settled = true;
      resolvePromise(value);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish({ durationSeconds: null, width: null, height: null });
    }, 30_000);

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.on('error', () => {
      clearTimeout(timer);
      finish({ durationSeconds: null, width: null, height: null });
    });
    child.on('close', () => {
      clearTimeout(timer);
      try {
        const parsed = JSON.parse(stdout) as {
          format?: { duration?: string };
          streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
        };
        const video = (parsed.streams ?? []).find((s) => s.codec_type === 'video');
        const duration = Number(parsed.format?.duration);
        finish({
          durationSeconds: Number.isFinite(duration) && duration > 0 ? Math.round(duration * 100) / 100 : null,
          width: video?.width ?? null,
          height: video?.height ?? null,
        });
      } catch {
        finish({ durationSeconds: null, width: null, height: null });
      }
    });
  });
}

/** Guard: an output path must stay inside STORAGE_ROOT. */
export function resolveRenderPath(relative: string): string {
  const root = resolve(getEnv().STORAGE_ROOT) + sep;
  const target = resolve(getEnv().STORAGE_ROOT, relative);
  if (!target.startsWith(root)) throw new Error('Render path is outside the storage root');
  return target;
}
