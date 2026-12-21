/**
 * Rendering operations owned by the video engine.
 *
 * Phase 1 declares the contract and the plan, but every operation throws
 * `NotImplementedInPhaseError`. A caller can therefore never receive a path to a file
 * that was not actually produced (Global Rules 9-11).
 *
 * Phase 5 implements these with real FFmpeg invocations.
 */

import type { AspectRatio, SubtitleCue } from '@promoai/shared';
import { cuesToSrt as sharedCuesToSrt } from '@promoai/shared';

export class NotImplementedInPhaseError extends Error {
  readonly operation: string;
  readonly phase: number;

  constructor(operation: string, phase: number, note: string) {
    super(`${operation} is not implemented yet (arrives in Phase ${phase}). ${note}`);
    this.name = 'NotImplementedInPhaseError';
    this.operation = operation;
    this.phase = phase;
  }
}

export interface RenderPlan {
  scenes: Array<{ sourcePath: string; durationSeconds: number; trimStart?: number }>;
  audioTracks: Array<{ sourcePath: string; volume: number; offsetSeconds?: number }>;
  subtitlesPath?: string;
  backgroundMusicPath?: string;
  aspectRatio: AspectRatio;
  fps: number;
  outputPath: string;
}

export type { SubtitleCue } from '@promoai/shared';

/**
 * Build the FFmpeg argument list for concatenating scenes and mixing audio.
 * Pure function: safe to unit-test, produces no side effects and no files.
 */
export function planConcatArgs(plan: RenderPlan, ffmpegPath = 'ffmpeg'): string[] {
  const args: string[] = [ffmpegPath, '-y'];
  for (const scene of plan.scenes) args.push('-i', scene.sourcePath);
  for (const track of plan.audioTracks) args.push('-i', track.sourcePath);

  const filterParts: string[] = [];
  const concatInputs = plan.scenes.map((_, index) => `[${index}:v:0]`).join('');
  filterParts.push(`${concatInputs}concat=n=${plan.scenes.length}:v=1:a=0[vcat]`);

  const audioInputOffset = plan.scenes.length;
  if (plan.audioTracks.length > 0) {
    plan.audioTracks.forEach((track, index) => {
      filterParts.push(`[${audioInputOffset + index}:a]volume=${track.volume}[a${index}]`);
    });
    const labels = plan.audioTracks.map((_, index) => `[a${index}]`).join('');
    filterParts.push(`${labels}amix=inputs=${plan.audioTracks.length}:normalize=0[aout]`);
  }

  args.push('-filter_complex', filterParts.join(';'));
  args.push('-map', '[vcat]');
  if (plan.audioTracks.length > 0) args.push('-map', '[aout]');
  if (plan.subtitlesPath) args.push('-vf', `subtitles=${plan.subtitlesPath}`);
  args.push('-r', String(plan.fps));
  args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p');
  if (plan.audioTracks.length > 0) args.push('-c:a', 'aac', '-b:a', '192k');
  args.push(plan.outputPath);
  return args;
}

/** Serialise cues to a valid SRT file body. The implementation lives in `@promoai/shared`. */
export function cuesToSrt(cues: SubtitleCue[]): string {
  return sharedCuesToSrt(cues);
}

export async function renderVideo(_plan: RenderPlan): Promise<never> {
  throw new NotImplementedInPhaseError('renderVideo', 5, 'Real FFmpeg composition is implemented in Phase 5.');
}

export async function concatenateScenes(_plan: RenderPlan): Promise<never> {
  throw new NotImplementedInPhaseError('concatenateScenes', 5, 'Scene concatenation is implemented in Phase 5.');
}

export async function burnSubtitles(_input: string, _cues: SubtitleCue[], _output: string): Promise<never> {
  throw new NotImplementedInPhaseError('burnSubtitles', 5, 'Subtitle embedding is implemented in Phase 5.');
}

export async function upscaleVideo(_input: string, _output: string, _scale: number): Promise<never> {
  throw new NotImplementedInPhaseError('upscaleVideo', 5, 'Video upscaling is implemented in Phase 5.');
}
