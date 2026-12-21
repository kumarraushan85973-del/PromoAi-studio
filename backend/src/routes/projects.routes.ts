/**
 * /api/v1/projects - CRUD for projects, scoped to the authenticated user.
 */

import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  createProjectSchema,
  projectListQuerySchema,
  updateProjectSchema,
  type ProjectStatus,
  type ProjectSummary,
} from '@promoai/shared';
import { prisma } from '@promoai/database';
import { authenticate, requireAuth } from '../middleware/auth.middleware.js';
import { parseBody, parseParams, parseQuery } from '../lib/validate.js';
import { created, noContent, ok, toPaginated } from '../lib/respond.js';
import { notFound } from '../lib/errors.js';
import { toAnalysisDetail } from '../services/analysis.service.js';
import { toScriptDetail, toStoryboardDetail } from '../services/script.service.js';
import { toNarrationDetail } from '../services/narration.service.js';
import { toVideoSummary } from '../services/render.service.js';

const router = Router();
router.use(authenticate);

const idParam = z.object({ id: z.uuid('Project id must be a UUID') });

interface ProjectRow {
  id: string;
  name: string;
  description: string | null;
  status: string;
  thumbnailUrl: string | null;
  sourceType: string | null;
  createdAt: Date;
  updatedAt: Date;
  _count?: { files: number; scripts: number; storyboards: number; generatedVideos: number };
}

function toSummary(row: ProjectRow): ProjectSummary {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status as ProjectStatus,
    thumbnailUrl: row.thumbnailUrl,
    sourceType: row.sourceType as ProjectSummary['sourceType'],
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    counts: {
      files: row._count?.files ?? 0,
      scripts: row._count?.scripts ?? 0,
      storyboards: row._count?.storyboards ?? 0,
      videos: row._count?.generatedVideos ?? 0,
    },
  };
}

const listSelect = {
  id: true,
  name: true,
  description: true,
  status: true,
  thumbnailUrl: true,
  sourceType: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { files: true, scripts: true, storyboards: true, generatedVideos: true } },
} as const;

router.get('/', async (req, res: Response) => {
  const auth = requireAuth(req);
  const query = parseQuery(req, projectListQuerySchema);

  const where = {
    userId: auth.userId,
    deletedAt: null,
    ...(query.status ? { status: query.status } : {}),
    ...(query.search
      ? {
          OR: [
            { name: { contains: query.search, mode: 'insensitive' as const } },
            { description: { contains: query.search, mode: 'insensitive' as const } },
          ],
        }
      : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.project.findMany({
      where,
      select: listSelect,
      orderBy: { updatedAt: 'desc' },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.project.count({ where }),
  ]);

  ok(res, toPaginated(rows.map(toSummary), total, query.page, query.pageSize));
});

router.post('/', async (req, res: Response) => {
  const auth = requireAuth(req);
  const input = parseBody(req, createProjectSchema);

  const project = await prisma.project.create({
    data: {
      userId: auth.userId,
      name: input.name,
      description: input.description ?? null,
      sourceType: input.sourceType ?? null,
    },
    select: listSelect,
  });

  created(res, toSummary(project));
});

router.get('/:id', async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);

  const project = await prisma.project.findFirst({
    where: { id, userId: auth.userId, deletedAt: null },
    select: {
      ...listSelect,
      files: {
        select: { id: true, originalName: true, mimeType: true, sizeBytes: true, sourceType: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      },
      analyses: {
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
      scripts: {
        orderBy: { version: 'desc' },
        take: 1,
      },
      storyboards: {
        orderBy: { version: 'desc' },
        take: 1,
      },
      narrations: {
        orderBy: { version: 'desc' },
        take: 1,
      },
      generatedVideos: {
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
  });

  if (!project) throw notFound('Project not found');

  const latest = project.analyses[0];
  const latestScript = project.scripts[0];
  const latestStoryboard = project.storyboards[0];
  const latestNarration = project.narrations[0];
  const latestVideo = project.generatedVideos[0];
  ok(res, {
    ...toSummary(project),
    files: project.files.map((file) => ({
      id: file.id,
      originalName: file.originalName,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      sourceType: file.sourceType,
      createdAt: file.createdAt.toISOString(),
    })),
    latestAnalysis: latest ? toAnalysisDetail(latest) : null,
    latestScript: latestScript ? toScriptDetail(latestScript) : null,
    latestStoryboard: latestStoryboard ? toStoryboardDetail(latestStoryboard) : null,
    latestNarration: latestNarration ? toNarrationDetail(latestNarration) : null,
    latestVideo: latestVideo
      ? toVideoSummary({ ...latestVideo, aspectRatio: latestVideo.aspectRatio ?? null })
      : null,
  });
});

router.patch('/:id', async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);
  const input = parseBody(req, updateProjectSchema);

  const existing = await prisma.project.findFirst({
    where: { id, userId: auth.userId, deletedAt: null },
    select: { id: true },
  });
  if (!existing) throw notFound('Project not found');

  const project = await prisma.project.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    },
    select: listSelect,
  });

  ok(res, toSummary(project));
});

/** Soft delete: keeps generated artefacts and audit history intact. */
router.delete('/:id', async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);

  const existing = await prisma.project.findFirst({
    where: { id, userId: auth.userId, deletedAt: null },
    select: { id: true },
  });
  if (!existing) throw notFound('Project not found');

  await prisma.project.update({ where: { id }, data: { deletedAt: new Date(), status: 'ARCHIVED' } });
  noContent(res);
});

export default router;
