/**
 * Presenter video for a project - Phase 4 capability, rendered on the CPU.
 *
 * The GPU path (LivePortrait/MuseTalk) is still unimplemented, so this composes a presenter clip
 * from the stored portrait and the project's measured narration. The result is labelled with its
 * `animationMode`: `audio-reactive` means the picture moves with the audio but the mouth does not
 * articulate speech. Nothing here ever reports lip-sync it did not perform.
 */

import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { GenerationOutcome, GenerationResult } from '@promoai/shared';
import { prisma, type PrismaClient } from '@promoai/database';
import { getEnv } from '../config/env.js';
import { getAIServices } from '../ai/registry.js';
import { outcomeOf } from '../ai/adapters/helpers.js';
import { createChildLogger } from '../lib/logger.js';
import { notFound, badRequest } from '../lib/errors.js';

const logger = createChildLogger('presenter');

export interface PresenterVideoSummary {
  id: string;
  projectId: string;
  avatarId: string;
  narrationId: string;
  fileUrl: string;
  durationSeconds: number;
  sizeBytes: number;
  provider: string;
  /** `audio-reactive` means motion + waveform driven by the audio, not lip-sync. */
  animationMode: 'lip-sync' | 'audio-reactive';
  animatedScope: 'face' | 'upper_body' | 'full_body';
  warnings: string[];
  createdAt: string;
}

/**
 * Render a presenter clip for a project.
 *
 * Requires a presenter with a rendered portrait and a measured narration; both are prerequisites
 * for producing anything real, so their absence is refused rather than worked around.
 */
export async function renderProjectPresenter(input: {
  projectId: string;
  userId: string;
  avatarId: string;
  narrationId?: string;
  client?: PrismaClient;
}): Promise<{ presenter: PresenterVideoSummary | null; outcome: GenerationOutcome }> {
  const db = input.client ?? prisma;
  const env = getEnv();

  const project = await db.project.findFirst({
    where: { id: input.projectId, userId: input.userId, deletedAt: null },
    select: { id: true, name: true },
  });
  if (!project) throw notFound('Project not found');

  const avatar = await db.aIAvatar.findFirst({
    where: { id: input.avatarId, userId: input.userId },
  });
  if (!avatar) throw notFound('Presenter not found for this user');
  if (!avatar.consentConfirmed) {
    throw badRequest('This presenter has no consent record, so it will not be animated.');
  }
  if (!avatar.previewPath) {
    throw badRequest('Render the presenter portrait first: POST /api/v1/avatars/:id/portrait');
  }

  const narration = input.narrationId
    ? await db.narration.findFirst({ where: { id: input.narrationId, projectId: project.id } })
    : await db.narration.findFirst({ where: { projectId: project.id }, orderBy: { createdAt: 'desc' } });
  if (!narration) {
    throw badRequest('Generate a narration first: a presenter clip is driven by the spoken audio.');
  }

  const id = randomUUID();
  const outputPath = resolve(env.STORAGE_ROOT, 'presenters', input.userId, `${project.id}-${id}.mp4`);

  const result: GenerationResult<{
    videoPath: string;
    hasAudio: boolean;
    animatedScope: 'face' | 'upper_body' | 'full_body';
    animationMode?: 'lip-sync' | 'audio-reactive';
  }> = await getAIServices().avatarGenerator.animate({
    portraitPath: avatar.previewPath,
    audioPath: narration.audioPath,
    outputPath,
    context: { userId: input.userId, projectId: project.id },
  });

  // Discriminated on `available` so the failure branch's `reason` is reachable and `output` is
  // known to exist below.
  if (!result.available) {
    logger.warn({ projectId: project.id, status: result.status, reason: result.reason }, 'presenter render failed');
    return { presenter: null, outcome: outcomeOf(result) };
  }

  const info = await stat(result.output.videoPath);
  const warnings = [...(result.warnings ?? [])];
  if (result.output.animationMode !== 'lip-sync') {
    warnings.push(
      'The presenter moves with the narration but the mouth is not lip-synced: that needs a CUDA lip-sync model.',
    );
  }

  const summary: PresenterVideoSummary = {
    id,
    projectId: project.id,
    avatarId: avatar.id,
    narrationId: narration.id,
    fileUrl: `/api/v1/projects/${project.id}/presenter/${id}/file`,
    durationSeconds: narration.durationSeconds,
    sizeBytes: info.size,
    provider: result.provider,
    animationMode: result.output.animationMode ?? 'audio-reactive',
    animatedScope: result.output.animatedScope,
    warnings,
    createdAt: new Date().toISOString(),
  };

  // Persisted as a GeneratedVideo row so the library and dashboard see it, tagged with the mode.
  await db.generatedVideo.create({
    data: {
      id,
      projectId: project.id,
      title: `${avatar.name} - presenter`,
      filePath: result.output.videoPath,
      mimeType: 'video/mp4',
      sizeBytes: BigInt(info.size),
      durationSeconds: narration.durationSeconds,
      status: 'COMPLETED',
      qualityReport: {
        provider: result.provider,
        measured: true,
        presenter: {
          avatarId: avatar.id,
          narrationId: narration.id,
          animationMode: summary.animationMode,
          animatedScope: summary.animatedScope,
        },
        warnings,
      } as unknown as object,
    },
  });

  logger.info(
    { projectId: project.id, presenterId: id, mode: summary.animationMode, bytes: info.size },
    'presenter rendered',
  );

  return { presenter: summary, outcome: outcomeOf(result) };
}
