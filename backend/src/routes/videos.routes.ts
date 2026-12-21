/**
 * /api/v1/videos - generated videos and the video-job API surface.
 *
 * In Phase 1 there is no generator, so:
 *  - GET /videos returns whatever real renders exist (normally none);
 *  - POST /jobs answers 503 with an explicit reason instead of queueing a fake job.
 */

import { Router, type Response } from 'express';
import { z } from 'zod';
import { type JobStatus, type VideoSummary } from '@promoai/shared';
import { prisma } from '@promoai/database';
import { authenticate, requireAuth } from '../middleware/auth.middleware.js';
import { parseBody, parseQuery } from '../lib/validate.js';
import { ok, toPaginated } from '../lib/respond.js';
import { serviceUnavailable } from '../lib/errors.js';
import { getAIServices } from '../ai/registry.js';
import { getEnv } from '../config/env.js';
import { toVideoSummary } from '../services/render.service.js';

const router = Router();
router.use(authenticate);

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(12),
});

const jobRequestSchema = z.object({
  projectId: z.uuid(),
  storyboardId: z.uuid().optional(),
  avatarId: z.uuid().optional(),
});

router.get('/', async (req, res: Response) => {
  const auth = requireAuth(req);
  const query = parseQuery(req, listQuery);

  const where = { project: { userId: auth.userId } };
  const [rows, total] = await Promise.all([
    prisma.generatedVideo.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true,
        projectId: true,
        title: true,
        status: true,
        aspectRatio: true,
        durationSeconds: true,
        width: true,
        height: true,
        sizeBytes: true,
        mimeType: true,
        thumbnailPath: true,
        qualityReport: true,
        createdAt: true,
      },
    }),
    prisma.generatedVideo.count({ where }),
  ]);

  // One mapping for every video payload, so the quality report and warnings appear everywhere.
  const items: VideoSummary[] = rows.map((row) =>
    toVideoSummary({ ...row, aspectRatio: row.aspectRatio ?? null }),
  );

  ok(res, toPaginated(items, total, query.page, query.pageSize));
});

/**
 * Explicitly refuses rather than queueing work that nothing can process.
 * Phase 3 adds the approved-storyboard gate; Phase 5 wires the real generator.
 */
router.post('/jobs', async (req, res: Response) => {
  const auth = requireAuth(req);
  const input = parseBody(req, jobRequestSchema);
  const env = getEnv();
  const services = getAIServices();

  const project = await prisma.project.findFirst({
    where: { id: input.projectId, userId: auth.userId, deletedAt: null },
    select: { id: true, name: true },
  });
  if (!project) {
    throw serviceUnavailable('Project not found or not accessible');
  }

  const videoHealth = await services.videoGenerator.health();

  throw serviceUnavailable(
    'Video generation is not available yet. No video job was created.',
    [
      { path: 'videoGenerator', message: `${videoHealth.provider}: ${videoHealth.detail}` },
      {
        path: 'executionMode',
        message: `AI_EXECUTION_MODE=${env.AI_EXECUTION_MODE}. Phase 5 adds the ComfyUI-backed video engine; Phase 4 adds presenter animation.`,
      },
    ],
  );
});

export default router;
