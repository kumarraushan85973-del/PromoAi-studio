/**
 * Narration orchestration (Phase 4).
 *
 * A narration is spoken from an *approved* storyboard's dialogue, so what is voiced is exactly
 * what the user signed off. The stored duration comes from ffprobe measuring the produced WAV,
 * never from a word-count estimate, because Phase 5 will lay video against it.
 *
 * Presenter animation is a separate, hardware-gated concern (see avatar-generator.ts).
 */

import { unlink } from 'node:fs/promises';
import type {
  GenerationOutcome,
  GenerationResult,
  NarrationDetail,
  ScenePlan,
  StoryboardDetail,
  VoiceSpec,
} from '@promoai/shared';
import type { PrismaClient } from '@promoai/database';
import { prisma } from '@promoai/database';
import { createChildLogger } from '../lib/logger.js';
import { badRequest, notFound } from '../lib/errors.js';
import { getAIServices } from '../ai/registry.js';

const logger = createChildLogger('narration');

function outcomeOf<T>(result: GenerationResult<T>): GenerationOutcome {
  if (result.available) return { succeeded: true, status: 'completed', reason: null, remedy: null };
  return {
    succeeded: false,
    status: result.status,
    reason: result.reason,
    remedy: result.remedy ?? null,
  };
}

interface NarrationRow {
  id: string;
  projectId: string;
  storyboardId: string;
  version: number;
  text: string;
  audioPath: string;
  format: string;
  sampleRate: number | null;
  durationSeconds: number;
  voiceId: string;
  speed: number;
  provider: string | null;
  model: string | null;
  createdAt: Date;
}

export function toNarrationDetail(row: NarrationRow): NarrationDetail {
  return {
    id: row.id,
    projectId: row.projectId,
    storyboardId: row.storyboardId,
    version: row.version,
    text: row.text,
    audioUrl: `/api/v1/projects/${row.projectId}/narrations/${row.id}/audio`,
    format: row.format === 'mp3' ? 'mp3' : 'wav',
    sampleRate: row.sampleRate,
    durationSeconds: row.durationSeconds,
    voiceId: row.voiceId,
    speed: row.speed,
    provider: row.provider,
    model: row.model,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * The words to speak, taken from the storyboard's scenes in order. Scene dialogue is the
 * source of truth: it is what the user approved when they approved the storyboard.
 */
export function narrationTextFromScenes(scenes: ScenePlan[]): string {
  return scenes
    .map((scene) => scene.dialogue.trim())
    .filter((line) => line.length > 0)
    .join('\n\n');
}

export interface GenerateNarrationResult {
  narration: NarrationDetail | null;
  outcome: GenerationOutcome;
  warnings: string[];
}

export async function generateNarration(input: {
  projectId: string;
  userId: string;
  storyboardId: string;
  spec: VoiceSpec;
  client?: PrismaClient;
}): Promise<GenerateNarrationResult> {
  const db = input.client ?? prisma;

  const project = await db.project.findFirst({
    where: { id: input.projectId, userId: input.userId, deletedAt: null },
    select: { id: true },
  });
  if (!project) throw notFound('Project not found');

  const storyboard = await db.storyboard.findFirst({
    where: { id: input.storyboardId, projectId: project.id },
  });
  if (!storyboard) throw notFound('Storyboard not found for this project');

  // Voicing an unapproved storyboard would let unapproved words become audio.
  if (!storyboard.isApproved) {
    throw badRequest('Approve the storyboard before narrating it.');
  }

  const scenes = Array.isArray(storyboard.scenes) ? (storyboard.scenes as unknown as ScenePlan[]) : [];
  const text = narrationTextFromScenes(scenes);
  if (text.length === 0) {
    throw badRequest('This storyboard has no scene dialogue to narrate.');
  }

  const result = await getAIServices().voiceGenerator.synthesize({
    text,
    spec: input.spec,
    context: { projectId: project.id, userId: input.userId },
  });

  if (!result.available) {
    logger.warn({ projectId: project.id, status: result.status, reason: result.reason }, 'narration failed');
    return { narration: null, outcome: outcomeOf(result), warnings: [] };
  }

  const audio = result.output;
  const previous = await db.narration.findFirst({
    where: { storyboardId: storyboard.id },
    orderBy: { version: 'desc' },
    select: { version: true },
  });

  const row = await db.narration.create({
    data: {
      projectId: project.id,
      storyboardId: storyboard.id,
      version: (previous?.version ?? 0) + 1,
      text,
      audioPath: audio.audioPath,
      format: audio.format,
      sampleRate: audio.sampleRate,
      durationSeconds: audio.durationSeconds,
      voiceId: input.spec.voiceId,
      speed: input.spec.speed,
      provider: result.provider,
      model: result.model ?? null,
    },
  });

  logger.info(
    { projectId: project.id, narrationId: row.id, durationSeconds: row.durationSeconds },
    'narration generated',
  );

  const warnings: string[] = [];
  // The narration should roughly match the storyboard it was spoken from.
  const storyboardDuration = storyboard.totalDurationSeconds;
  if (storyboardDuration && storyboardDuration > 0) {
    const ratio = audio.durationSeconds / storyboardDuration;
    if (ratio > 1.25) {
      warnings.push(
        `Narration runs ${Math.round(audio.durationSeconds)}s against a ${storyboardDuration}s storyboard. ` +
          `Scenes will need lengthening, or the voice speed increased.`,
      );
    } else if (ratio < 0.6) {
      warnings.push(
        `Narration runs ${Math.round(audio.durationSeconds)}s against a ${storyboardDuration}s storyboard. ` +
          `Scenes will need tightening, or the voice speed reduced.`,
      );
    }
  }

  return {
    narration: toNarrationDetail(row),
    outcome: outcomeOf(result),
    warnings: [...(result.warnings ?? []), ...warnings],
  };
}

/** Delete a narration and its audio file. Best effort on the file. */
export async function deleteNarration(input: {
  projectId: string;
  userId: string;
  narrationId: string;
  client?: PrismaClient;
}): Promise<void> {
  const db = input.client ?? prisma;
  const row = await db.narration.findFirst({
    where: {
      id: input.narrationId,
      projectId: input.projectId,
      project: { userId: input.userId, deletedAt: null },
    },
  });
  if (!row) throw notFound('Narration not found for this project');

  await db.narration.delete({ where: { id: row.id } });
  await unlink(row.audioPath).catch(() => undefined);
}

export interface NarrationWithStoryboard {
  narration: NarrationDetail;
  storyboard: StoryboardDetail | null;
}
