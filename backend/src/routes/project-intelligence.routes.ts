/**
 * /api/v1/projects/:id/files and /api/v1/projects/:id/analysis - Phase 2 ingestion and
 * project intelligence.
 *
 * Uploads arrive as a raw binary body (`Content-Type: application/octet-stream`) with the
 * original name in the `X-File-Name` header. That avoids pulling in multipart middleware while
 * keeping the on-disk name independent of client input (see services/storage.service.ts).
 */

import express, { Router, type Response } from 'express';
import { z } from 'zod';
import {
  runAnalysisSchema,
  type AnalysisDetail,
  type InputSourceType,
  type UploadedFileSummary,
} from '@promoai/shared';
import { prisma } from '@promoai/database';
import { getEnv } from '../config/env.js';
import { authenticate, requireAuth } from '../middleware/auth.middleware.js';
import { parseBody, parseParams } from '../lib/validate.js';
import { created, ok } from '../lib/respond.js';
import { badRequest, notFound, serviceUnavailable } from '../lib/errors.js';
import { deleteStoredFile, saveUpload } from '../services/storage.service.js';
import { runProjectAnalysis, toAnalysisDetail } from '../services/analysis.service.js';

const router = Router();
router.use(authenticate);

const idParam = z.object({ id: z.uuid('Project id must be a UUID') });
const analysisParam = z.object({ id: z.uuid('Project id must be a UUID'), analysisId: z.uuid() });

async function requireProject(projectId: string, userId: string): Promise<void> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId, deletedAt: null },
    select: { id: true },
  });
  if (!project) throw notFound('Project not found');
}

function toFileSummary(file: {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  sourceType: string;
  createdAt: Date;
}): UploadedFileSummary {
  return {
    id: file.id,
    originalName: file.originalName,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    sourceType: file.sourceType as InputSourceType,
    createdAt: file.createdAt.toISOString(),
  };
}

/**
 * Upload one file. The body is the file itself; the name comes from `X-File-Name`.
 * The limit is enforced twice: by express.raw() and again in saveUpload().
 */
router.post(
  '/:id/files',
  express.raw({ type: 'application/octet-stream', limit: getEnv().MAX_UPLOAD_BYTES }),
  async (req, res: Response) => {
    const auth = requireAuth(req);
    const { id } = parseParams(req, idParam);
    await requireProject(id, auth.userId);

    const headerName = req.header('x-file-name');
    if (!headerName) {
      throw badRequest('Missing X-File-Name header describing the uploaded file');
    }

    const body = req.body as unknown;
    if (!Buffer.isBuffer(body) || body.byteLength === 0) {
      throw badRequest(
        'Upload the file as the raw request body with Content-Type: application/octet-stream',
      );
    }

    const stored = await saveUpload({
      userId: auth.userId,
      originalName: decodeURIComponent(headerName),
      mimeType: req.header('x-file-type') ?? undefined,
      bytes: body,
    });

    // Reuse an identical file in the same project instead of storing duplicates.
    const duplicate = await prisma.uploadedFile.findFirst({
      where: { projectId: id, userId: auth.userId, checksum: stored.checksum },
      select: { id: true },
    });
    if (duplicate) {
      await deleteStoredFile(stored.storedPath);
      const existing = await prisma.uploadedFile.findUniqueOrThrow({
        where: { id: duplicate.id },
        select: {
          id: true,
          originalName: true,
          mimeType: true,
          sizeBytes: true,
          sourceType: true,
          createdAt: true,
        },
      });
      ok(res, toFileSummary(existing), 200);
      return;
    }

    const row = await prisma.uploadedFile.create({
      data: {
        projectId: id,
        userId: auth.userId,
        originalName: stored.originalName,
        storedPath: stored.storedPath,
        mimeType: stored.mimeType,
        sizeBytes: stored.sizeBytes,
        checksum: stored.checksum,
        sourceType: stored.sourceType,
      },
      select: {
        id: true,
        originalName: true,
        mimeType: true,
        sizeBytes: true,
        sourceType: true,
        createdAt: true,
      },
    });

    created(res, toFileSummary(row));
  },
);

router.get('/:id/files', async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);
  await requireProject(id, auth.userId);

  const files = await prisma.uploadedFile.findMany({
    where: { projectId: id, userId: auth.userId },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      originalName: true,
      mimeType: true,
      sizeBytes: true,
      sourceType: true,
      createdAt: true,
    },
  });

  ok(res, files.map(toFileSummary));
});

router.delete('/:id/files/:fileId', async (req, res: Response) => {
  const auth = requireAuth(req);
  const params = parseParams(req, z.object({ id: z.uuid(), fileId: z.uuid() }));

  const file = await prisma.uploadedFile.findFirst({
    where: { id: params.fileId, projectId: params.id, userId: auth.userId },
    select: { id: true, storedPath: true },
  });
  if (!file) throw notFound('File not found for this project');

  await prisma.uploadedFile.delete({ where: { id: file.id } });
  await deleteStoredFile(file.storedPath);
  res.status(204).end();
});

/**
 * Run an analysis. Synchronous on purpose: Redis is optional in this deployment, so the work
 * happens inside the request and the outcome (completed, not configured, failed) is returned
 * and persisted. HTTP status stays 200 - the analysis status carries the outcome.
 */
router.post('/:id/analysis', async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);
  const input = parseBody(req, runAnalysisSchema);
  await requireProject(id, auth.userId);

  const env = getEnv();
  if (env.LLM_PROVIDER === 'none') {
    throw serviceUnavailable(
      'Project analysis needs an LLM. LLM_PROVIDER=none disables it; set LLM_PROVIDER=ollama.',
    );
  }

  const result = await runProjectAnalysis({ projectId: id, userId: auth.userId, source: input.source });
  ok(res, result.analysis satisfies AnalysisDetail);
});

router.get('/:id/analysis', async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);
  await requireProject(id, auth.userId);

  const rows = await prisma.projectAnalysis.findMany({
    where: { projectId: id },
    orderBy: { createdAt: 'desc' },
    take: 20,
  });

  ok(res, rows.map(toAnalysisDetail));
});

router.get('/:id/analysis/:analysisId', async (req, res: Response) => {
  const auth = requireAuth(req);
  const params = parseParams(req, analysisParam);
  await requireProject(params.id, auth.userId);

  const row = await prisma.projectAnalysis.findFirst({
    where: { id: params.analysisId, projectId: params.id },
  });
  if (!row) throw notFound('Analysis not found for this project');
  ok(res, toAnalysisDetail(row));
});

export default router;
