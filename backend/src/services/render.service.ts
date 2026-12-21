/**
 * Video render orchestration (Phase 5).
 *
 * A render takes an approved storyboard, optionally its measured narration, and produces a real
 * MP4. A `VideoJob` row records every attempt; a `GeneratedVideo` row exists only when a file
 * was genuinely written and verified.
 *
 * The output is a deterministic FFmpeg composition of generated scene cards, NOT AI-generated
 * footage. `provider` says so ("ffmpeg-compositor") so the two are never confused.
 */

import { mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import type {
  AspectRatio,
  GenerationOutcome,
  QualityCheck,
  QualityStatus,
  ScenePlan,
  ScriptConfig,
  StoryboardDetail,
  VideoQualityReport,
  VideoSummary,
} from '@promoai/shared';
import type { PrismaClient } from '@promoai/database';
import { prisma } from '@promoai/database';
import { getEnv } from '../config/env.js';
import { createChildLogger } from '../lib/logger.js';
import { badRequest, notFound } from '../lib/errors.js';
import { renderStoryboard } from './video-render.service.js';
import { QUALITY_PROVIDER, inspectVideo } from './video-quality.service.js';
import { extractVideoThumbnail } from './video-thumbnail.service.js';

const logger = createChildLogger('render-job');

export const RENDER_PROVIDER = 'ffmpeg-compositor';

/** Job statuses that mean "do not start another render for this project". */
const ACTIVE_STATUSES = ['QUEUED', 'RUNNING'] as const;

export interface RenderResult {
  video: VideoSummary | null;
  outcome: GenerationOutcome;
}

export async function renderProjectVideo(input: {
  projectId: string;
  userId: string;
  narrationId?: string;
  /** Cross-fade length between scenes, in seconds. Omitted means the renderer's default. */
  transitionSeconds?: number;
  client?: PrismaClient;
}): Promise<RenderResult> {
  const db = input.client ?? prisma;
  const env = getEnv();

  const project = await db.project.findFirst({
    where: { id: input.projectId, userId: input.userId, deletedAt: null },
    select: { id: true, name: true },
  });
  if (!project) throw notFound('Project not found');

  // Prefer the approved storyboard: there can be several v1 rows (one per script), so
  // ordering by version alone would pick an arbitrary, possibly unapproved, one.
  const storyboard =
    (await db.storyboard.findFirst({
      where: { projectId: project.id, isApproved: true },
      orderBy: { createdAt: 'desc' },
    })) ??
    (await db.storyboard.findFirst({
      where: { projectId: project.id },
      orderBy: { createdAt: 'desc' },
    }));
  if (!storyboard) throw badRequest('This project has no storyboard to render.');
  if (!storyboard.isApproved) {
    throw badRequest('Approve the storyboard before rendering a video.');
  }

  const scenes = Array.isArray(storyboard.scenes) ? (storyboard.scenes as unknown as ScenePlan[]) : [];
  if (scenes.length === 0) {
    throw badRequest('The approved storyboard has no scenes to render.');
  }

  const script = await db.marketingScript.findUnique({
    where: { id: storyboard.scriptId },
    select: { config: true },
  });
  const config = (script?.config ?? {}) as Partial<ScriptConfig>;
  const aspectRatio = config.aspectRatio ?? '16:9';

  // Narration: an explicit one, or the newest for this storyboard.
  const narration = input.narrationId
    ? await db.narration.findFirst({
        where: { id: input.narrationId, projectId: project.id, storyboardId: storyboard.id },
      })
    : await db.narration.findFirst({
        where: { projectId: project.id, storyboardId: storyboard.id },
        orderBy: { version: 'desc' },
      });

  if (input.narrationId && !narration) {
    throw notFound('Narration not found for this storyboard');
  }

  // Refuse to run two renders at once for the same project.
  const active = await db.videoJob.findFirst({
    where: { projectId: project.id, status: { in: [...ACTIVE_STATUSES] } },
    select: { id: true },
  });
  if (active) {
    throw badRequest('A render is already running for this project. Wait for it to finish.');
  }

  const job = await db.videoJob.create({
    data: {
      projectId: project.id,
      userId: input.userId,
      storyboardId: storyboard.id,
      status: 'RUNNING',
      provider: RENDER_PROVIDER,
      progress: 0,
      startedAt: new Date(),
      params: {
        aspectRatio,
        sceneCount: scenes.length,
        narrationId: narration?.id ?? null,
        narrationDurationSeconds: narration?.durationSeconds ?? null,
        transitionSeconds: input.transitionSeconds ?? null,
      } as unknown as object,
    },
  });

  const workId = randomUUID();
  const workDir = resolve(env.STORAGE_ROOT, 'tmp', `render-${workId}`);
  const outputPath = resolve(env.STORAGE_ROOT, 'renders', project.id, `${workId}.mp4`);

  try {
    await mkdir(join(resolve(env.STORAGE_ROOT), 'renders'), { recursive: true });

    const rendered = await renderStoryboard({
      scenes,
      narrationPath: narration?.audioPath ?? null,
      aspectRatio,
      fps: 30,
      outputPath,
      workDir,
      transitionSeconds: input.transitionSeconds,
    });

    const warnings: string[] = [...rendered.warnings];
    if (!narration) {
      warnings.push('Rendered without narration: no audio track was added.');
    }
    if (rendered.subtitles === 'unavailable') {
      warnings.push('No burned-in subtitles: the subtitle pass failed and the render continued without it.');
    }
    if (narration && Math.abs(rendered.durationSeconds - narration.durationSeconds) > 1.5) {
      warnings.push(
        `Video is ${rendered.durationSeconds.toFixed(1)}s but narration is ${narration.durationSeconds.toFixed(1)}s. ` +
          `Scene durations do not match the spoken audio.`,
      );
    }

    // Phase 6: measure the finished file independently of what the encoder reported.
    // The expected length is the timeline the renderer actually built (it fits narration), not
    // the storyboard's raw scene durations - otherwise a fitted render would fail its own check.
    const plannedDurationSeconds = rendered.plannedDurationSeconds;

    let quality: VideoQualityReport;
    try {
      quality = await inspectVideo({
        filePath: outputPath,
        expectations: {
          aspectRatio,
          expectedFps: 30,
          plannedDurationSeconds,
          narrationDurationSeconds: narration?.durationSeconds ?? null,
          narrationExpected: Boolean(narration),
          render: {
            sceneCount: scenes.length,
            hasAudio: Boolean(narration),
            subtitles: rendered.subtitles,
            transitionSeconds: rendered.transitionSeconds,
            plannedDurationSeconds: rendered.plannedDurationSeconds,
            narrationSeconds: rendered.narrationSeconds,
          },
        },
      });
    } catch (error) {
      // A validation failure must not throw away a file that was really written.
      const message = error instanceof Error ? error.message : String(error);
      logger.warn({ err: message }, 'quality validation could not run');
      quality = {
        status: 'WARN',
        checkedAt: new Date().toISOString(),
        provider: QUALITY_PROVIDER,
        checks: [
          {
            id: 'inspection',
            label: 'Inspection',
            status: 'WARN',
            detail: `Quality validation could not run: ${message.slice(0, 300)}`,
          },
        ],
        warnings: [`Inspection: quality validation could not run (${message.slice(0, 200)}).`],
        render: {
          sceneCount: scenes.length,
          hasAudio: Boolean(narration),
          subtitles: rendered.subtitles,
          transitionSeconds: rendered.transitionSeconds,
          plannedDurationSeconds: rendered.plannedDurationSeconds,
          narrationSeconds: rendered.narrationSeconds,
        },
      };
    }

    // A library preview, taken from the finished file. Best effort: a thumbnail that cannot be
    // extracted is logged, never a reason to throw away a render that really was written.
    const thumbnail = await extractVideoThumbnail({
      videoPath: outputPath,
      outputPath: join(dirname(outputPath), `${workId}.jpg`),
      durationSeconds: rendered.durationSeconds,
    });

    const allWarnings = [...warnings, ...quality.warnings.filter((warning) => !warnings.includes(warning))];

    const video = await db.generatedVideo.create({
      data: {
        projectId: project.id,
        videoJobId: job.id,
        title: storyboard.title ?? project.name,
        filePath: outputPath,
        thumbnailPath: thumbnail.path,
        mimeType: 'video/mp4',
        sizeBytes: BigInt(rendered.sizeBytes),
        durationSeconds: rendered.durationSeconds,
        width: rendered.width,
        height: rendered.height,
        fps: 30,
        aspectRatio: toPrismaAspectRatio(aspectRatio),
        status: 'COMPLETED',
        qualityReport: {
          ...quality,
          // `provider` stays as the quality service set it: it names the tools that measured the
          // file, not the renderer that wrote it. Render facts live under `render`.
          measured: true,
          sceneCount: scenes.length,
          hasAudio: Boolean(narration),
          subtitles: rendered.subtitles,
          transitionSeconds: rendered.transitionSeconds,
          plannedDurationSeconds: rendered.plannedDurationSeconds,
          narrationSeconds: rendered.narrationSeconds,
          warnings: allWarnings,
        } as unknown as object,
      },
    });

    await db.videoJob.update({
      where: { id: job.id },
      data: { status: 'COMPLETED', progress: 100, completedAt: new Date(), model: RENDER_PROVIDER },
    });
    await db.project.update({ where: { id: project.id }, data: { status: 'COMPLETED' } });

    logger.info(
      { projectId: project.id, videoId: video.id, durationSeconds: rendered.durationSeconds },
      'render completed',
    );

    return {
      video: toVideoSummary(video, allWarnings),
      outcome: { succeeded: true, status: 'completed', reason: null, remedy: null },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db.videoJob.update({
      where: { id: job.id },
      data: { status: 'FAILED', errorCode: 'RENDER_FAILED', errorMessage: message.slice(0, 2000), completedAt: new Date() },
    });
    await db.project.update({ where: { id: project.id }, data: { status: 'FAILED' } });
    logger.error({ projectId: project.id, err: message }, 'render failed');

    return {
      video: null,
      outcome: { succeeded: false, status: 'failed', reason: message, remedy: null },
    };
  }
}

/** Map the shared `16:9` form onto Prisma's `RATIO_16_9` enum. */
export function toPrismaAspectRatio(value: AspectRatio): 'RATIO_16_9' | 'RATIO_9_16' | 'RATIO_1_1' | 'RATIO_4_5' {
  switch (value) {
    case '9:16':
      return 'RATIO_9_16';
    case '1:1':
      return 'RATIO_1_1';
    case '4:5':
      return 'RATIO_4_5';
    default:
      return 'RATIO_16_9';
  }
}

/** Map Prisma's enum back to the shared form. */
export function fromPrismaAspectRatio(value: string | null): AspectRatio | null {
  if (!value) return null;
  const map: Record<string, AspectRatio> = {
    RATIO_16_9: '16:9',
    RATIO_9_16: '9:16',
    RATIO_1_1: '1:1',
    RATIO_4_5: '4:5',
  };
  return map[value] ?? null;
}

interface VideoRow {
  id: string;
  projectId: string;
  title: string;
  /** Not needed for the summary, and not selected by every query. */
  filePath?: string;
  /** Absent on rows rendered before thumbnails existed. */
  thumbnailPath?: string | null;
  mimeType: string;
  sizeBytes: bigint;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  aspectRatio: string | null;
  status: string;
  qualityReport?: unknown;
  createdAt: Date;
}

const QUALITY_STATUSES: readonly QualityStatus[] = ['PASS', 'WARN', 'FAIL'];

/**
 * Read a stored quality report back into the shared shape.
 *
 * Old rows (rendered before Phase 6) have metadata but no status/checks, and are reported as
 * "not validated" rather than assumed to be fine.
 */
export function toQualityReport(value: unknown): VideoQualityReport | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<VideoQualityReport>;
  if (typeof candidate.status !== 'string' || !QUALITY_STATUSES.includes(candidate.status as QualityStatus)) return null;
  if (!Array.isArray(candidate.checks) || typeof candidate.checkedAt !== 'string') return null;

  const warnings = Array.isArray(candidate.warnings)
    ? candidate.warnings.filter((warning): warning is string => typeof warning === 'string')
    : [];

  return {
    status: candidate.status as QualityStatus,
    checkedAt: candidate.checkedAt,
    provider: typeof candidate.provider === 'string' ? candidate.provider : QUALITY_PROVIDER,
    checks: candidate.checks as QualityCheck[],
    warnings,
    ...(candidate.render ? { render: candidate.render } : {}),
  };
}

/** Warnings recorded with the video, whether or not it has a full quality report. */
function storedWarnings(value: unknown): string[] {
  if (!value || typeof value !== 'object') return [];
  const candidate = value as { warnings?: unknown };
  if (!Array.isArray(candidate.warnings)) return [];
  return candidate.warnings.filter((warning): warning is string => typeof warning === 'string');
}

export function toVideoSummary(row: VideoRow, warnings?: string[]): VideoSummary {
  return {
    id: row.id,
    projectId: row.projectId,
    title: row.title,
    status: (row.status === 'COMPLETED' ? 'COMPLETED' : 'FAILED') as VideoSummary['status'],
    aspectRatio: fromPrismaAspectRatio(row.aspectRatio),
    durationSeconds: row.durationSeconds,
    width: row.width,
    height: row.height,
    sizeBytes: Number(row.sizeBytes),
    mimeType: row.mimeType,
    fileUrl: `/api/v1/projects/${row.projectId}/videos/${row.id}/file`,
    // Null rather than a guessed image when no frame was ever extracted; the UI falls back.
    thumbnailUrl: row.thumbnailPath
      ? `/api/v1/projects/${row.projectId}/videos/${row.id}/thumbnail`
      : null,
    provider: RENDER_PROVIDER,
    quality: toQualityReport(row.qualityReport),
    warnings: warnings ?? storedWarnings(row.qualityReport),
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Re-measure an already-rendered video.
 *
 * Videos rendered before Phase 6 have no checks in their report; this rebuilds the expectations
 * from the job that produced the file and runs the same measurement again.
 */
export async function revalidateProjectVideo(input: {
  projectId: string;
  userId: string;
  videoId: string;
  client?: PrismaClient;
}): Promise<{ video: VideoSummary; quality: VideoQualityReport }> {
  const db = input.client ?? prisma;

  const row = await db.generatedVideo.findFirst({
    where: {
      id: input.videoId,
      projectId: input.projectId,
      project: { userId: input.userId, deletedAt: null },
    },
    include: {
      videoJob: { select: { params: true, storyboardId: true } },
    },
  });
  if (!row) throw notFound('Video not found for this project');

  const params = (row.videoJob?.params ?? {}) as {
    transitionSeconds?: number | null;
    narrationId?: string | null;
  };

  const storyboard = row.videoJob?.storyboardId
    ? await db.storyboard.findUnique({ where: { id: row.videoJob.storyboardId }, select: { scenes: true } })
    : null;
  const scenes = Array.isArray(storyboard?.scenes) ? (storyboard.scenes as unknown as ScenePlan[]) : [];

  const transitionSeconds = typeof params.transitionSeconds === 'number' ? params.transitionSeconds : 0;

  // Prefer the timeline the renderer actually built: it fits the scenes to the narration, so
  // recomputing from the storyboard would grade a fitted render against the unfitted plan.
  const recordedRender = (row.qualityReport as VideoQualityReport | null)?.render ?? undefined;
  const recordedPlan =
    typeof recordedRender?.plannedDurationSeconds === 'number' ? recordedRender.plannedDurationSeconds : null;

  const plannedDurationSeconds =
    recordedPlan ??
    (scenes.length > 0
      ? scenes.reduce((sum, scene) => sum + scene.durationSeconds, 0) -
        transitionSeconds * Math.max(scenes.length - 1, 0)
      : null);

  const narration = params.narrationId
    ? await db.narration.findUnique({ where: { id: params.narrationId }, select: { durationSeconds: true } })
    : null;

  const narrationSeconds = narration?.durationSeconds ?? recordedRender?.narrationSeconds ?? null;

  const aspectRatio = fromPrismaAspectRatio(row.aspectRatio) ?? inferAspectRatio(row.width, row.height);

  const quality = await inspectVideo({
    filePath: row.filePath,
    expectations: {
      aspectRatio,
      expectedFps: row.fps ?? 30,
      plannedDurationSeconds,
      narrationDurationSeconds: narrationSeconds,
      narrationExpected: Boolean(narration) || recordedRender?.hasAudio === true,
      render: {
        sceneCount: scenes.length || null,
        hasAudio: Boolean(narration) || recordedRender?.hasAudio === true,
        subtitles: (row.qualityReport as { subtitles?: string } | null)?.subtitles ?? null,
        transitionSeconds,
        plannedDurationSeconds,
        narrationSeconds,
      },
    },
  });

  // Rows rendered before thumbnails existed get one now, from the same stored MP4.
  const thumbnailPath =
    row.thumbnailPath ??
    (
      await extractVideoThumbnail({
        videoPath: row.filePath,
        outputPath: row.filePath.replace(/\.mp4$/i, '.jpg'),
        durationSeconds: row.durationSeconds,
      })
    ).path;

  const updated = await db.generatedVideo.update({
    where: { id: row.id },
    data: {
      thumbnailPath,
      qualityReport: {
        ...quality,
        // As in renderProjectVideo: the provider names the measuring tools, not the renderer.
        measured: true,
        sceneCount: scenes.length || null,
        hasAudio: Boolean(narration) || recordedRender?.hasAudio === true,
        subtitles: (row.qualityReport as { subtitles?: string } | null)?.subtitles ?? null,
        transitionSeconds,
        plannedDurationSeconds,
        narrationSeconds,
        warnings: quality.warnings,
      } as unknown as object,
    },
  });

  logger.info({ videoId: row.id, status: quality.status }, 'video quality re-measured');

  return {
    video: toVideoSummary({ ...updated, aspectRatio: updated.aspectRatio ?? null }),
    quality,
  };
}

/** When a row predates the aspect-ratio column, the pixels still say what it was. */
function inferAspectRatio(width: number | null, height: number | null): AspectRatio {
  if (!width || !height) return '16:9';
  const ratio = width / height;
  if (Math.abs(ratio - 9 / 16) < 0.02) return '9:16';
  if (Math.abs(ratio - 1) < 0.02) return '1:1';
  if (Math.abs(ratio - 4 / 5) < 0.02) return '4:5';
  return '16:9';
}

export type { StoryboardDetail };
