/**
 * /api/v1/projects/:id/videos - Phase 5 rendering, Phase 6 quality validation, playback.
 *
 * A render is started from an approved storyboard and finishes inside the request (like the
 * earlier phases, no queue is required). The stored file is served back with range support so
 * the browser can scrub it, and every video carries the quality report measured from that file.
 */

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Router, type Response } from 'express';
import { z } from 'zod';
import type { VideoSummary } from '@promoai/shared';
import { prisma } from '@promoai/database';
import { authenticate, authenticateMedia, requireAuth } from '../middleware/auth.middleware.js';
import { parseBody, parseParams } from '../lib/validate.js';
import { ok } from '../lib/respond.js';
import { notFound } from '../lib/errors.js';
import { renderProjectVideo, revalidateProjectVideo, toVideoSummary } from '../services/render.service.js';
import { renderProjectPresenter } from '../services/presenter.service.js';

const router = Router();

const idParam = z.object({ id: z.uuid('Project id must be a UUID') });

const renderRequestSchema = z.object({
  /** Optional: render against a specific narration rather than the newest one. */
  narrationId: z.uuid().optional(),
  /** Optional cross-fade length between scenes, in seconds. Defaults to 0.5. */
  transitionSeconds: z.coerce.number().min(0).max(3).optional(),
});

const presenterRequestSchema = z.object({
  /** Which stored presenter to animate. */
  avatarId: z.uuid(),
  /** Optional: animate against a specific narration rather than the newest one. */
  narrationId: z.uuid().optional(),
});

/**
 * Render a presenter clip: stored portrait + measured narration.
 *
 * Runs on the CPU. The response says plainly whether the picture was lip-synced or only made
 * audio-reactive, so nobody has to guess what they are looking at.
 */
router.post('/:id/presenter', authenticate, async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);
  const input = parseBody(req, presenterRequestSchema);

  const result = await renderProjectPresenter({
    projectId: id,
    userId: auth.userId,
    avatarId: input.avatarId,
    narrationId: input.narrationId,
  });

  ok(res, { presenter: result.presenter, outcome: result.outcome });
});

/** Render the approved storyboard into an MP4. */
router.post('/:id/videos', authenticate, async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);
  const input = parseBody(req, renderRequestSchema);

  const result = await renderProjectVideo({
    projectId: id,
    userId: auth.userId,
    narrationId: input.narrationId,
    transitionSeconds: input.transitionSeconds,
  });

  // HTTP stays 200: `outcome` carries whether a file was actually produced.
  ok(res, { video: result.video, outcome: result.outcome });
});

router.get('/:id/videos', authenticate, async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);

  const project = await prisma.project.findFirst({
    where: { id, userId: auth.userId, deletedAt: null },
    select: { id: true },
  });
  if (!project) throw notFound('Project not found');

  const rows = await prisma.generatedVideo.findMany({
    where: { projectId: id },
    orderBy: { createdAt: 'desc' },
  });

  ok(
    res,
    rows.map((row) =>
      toVideoSummary({ ...row, aspectRatio: row.aspectRatio ?? null }),
    ) satisfies VideoSummary[],
  );
});

/** Re-measure an already-rendered video (used for files rendered before quality validation existed). */
router.post('/:id/videos/:videoId/validate', authenticate, async (req, res: Response) => {
  const auth = requireAuth(req);
  const params = parseParams(req, z.object({ id: z.uuid(), videoId: z.uuid() }));

  const result = await revalidateProjectVideo({
    projectId: params.id,
    userId: auth.userId,
    videoId: params.videoId,
  });

  ok(res, { video: result.video, quality: result.quality });
});

/**
 * Stream the rendered MP4 with range support.
 *
 * Uses `authenticateMedia` because the browser's own media requests cannot carry a bearer
 * header; see that middleware for the `?token=` fallback.
 */
router.get('/:id/videos/:videoId/file', authenticateMedia, async (req, res: Response) => {
  const auth = requireAuth(req);
  const params = parseParams(req, z.object({ id: z.uuid(), videoId: z.uuid() }));

  const row = await prisma.generatedVideo.findFirst({
    where: {
      id: params.videoId,
      projectId: params.id,
      project: { userId: auth.userId, deletedAt: null },
    },
  });
  if (!row) throw notFound('Video not found for this project');

  let info;
  try {
    info = await stat(row.filePath);
  } catch {
    throw notFound('The rendered video file is missing from storage');
  }

  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), info.size - 1) : info.size - 1;
      if (start >= 0 && start <= end && end < info.size) {
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${info.size}`);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Length', String(end - start + 1));
        res.setHeader('Content-Type', row.mimeType);
        createReadStream(row.filePath, { start, end }).pipe(res);
        return;
      }
    }
  }

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Length', String(info.size));
  res.setHeader('Content-Type', row.mimeType);
  createReadStream(row.filePath).pipe(res);
});

/**
 * Serve the preview frame extracted from the rendered file.
 *
 * Same rule as the video stream: an `<img>` cannot send a bearer header either, so
 * `authenticateMedia` accepts the short-lived `?token=` for this route too.
 */
router.get('/:id/videos/:videoId/thumbnail', authenticateMedia, async (req, res: Response) => {
  const auth = requireAuth(req);
  const params = parseParams(req, z.object({ id: z.uuid(), videoId: z.uuid() }));

  const row = await prisma.generatedVideo.findFirst({
    where: {
      id: params.videoId,
      projectId: params.id,
      project: { userId: auth.userId, deletedAt: null },
    },
    select: { thumbnailPath: true },
  });
  if (!row) throw notFound('Video not found for this project');
  // Honest 404 rather than a placeholder image: this video has no extracted frame.
  if (!row.thumbnailPath) throw notFound('No thumbnail has been extracted for this video');

  let info;
  try {
    info = await stat(row.thumbnailPath);
  } catch {
    throw notFound('The thumbnail file is missing from storage');
  }

  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Content-Length', String(info.size));
  res.setHeader('Cache-Control', 'private, max-age=3600');
  createReadStream(row.thumbnailPath).pipe(res);
});

export default router;