/**
 * /api/v1/projects/:id/narrations - Phase 4 voice narration.
 *
 * Narration is spoken from an approved storyboard, and every stored row points at a real WAV
 * that ffprobe measured. The audio endpoint streams that file back with range support so the
 * browser can play it without loading the whole thing.
 */

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { narrateSchema, type NarrationDetail, type VoiceGenerator } from '@promoai/shared';
import { prisma } from '@promoai/database';
import { getEnv } from '../config/env.js';
import { authenticate, requireAuth } from '../middleware/auth.middleware.js';
import { parseBody, parseParams } from '../lib/validate.js';
import { ok } from '../lib/respond.js';
import { notFound, serviceUnavailable } from '../lib/errors.js';
import { getAIServices } from '../ai/registry.js';
import {
  deleteNarration,
  generateNarration,
  toNarrationDetail,
} from '../services/narration.service.js';

const router = Router();
router.use(authenticate);

const idParam = z.object({ id: z.uuid('Project id must be a UUID') });

/** Voices come from the engine, never from a hard-coded list. */
router.get('/:id/voices', async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);

  const project = await prisma.project.findFirst({
    where: { id, userId: auth.userId, deletedAt: null },
    select: { id: true },
  });
  if (!project) throw notFound('Project not found');

  const generator: VoiceGenerator = getAIServices().voiceGenerator;
  const result = await generator.listVoices();

  if (!result.available) {
    ok(res, {
      voices: [],
      outcome: {
        succeeded: false,
        status: result.status,
        reason: result.reason,
        remedy: result.remedy ?? null,
      },
    });
    return;
  }

  ok(res, {
    voices: result.output,
    outcome: { succeeded: true, status: 'completed', reason: null, remedy: null },
  });
});

/** Generate narration audio for an approved storyboard. */
router.post('/:id/narrations', async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);
  const input = parseBody(req, narrateSchema);

  if (getEnv().TTS_PROVIDER === 'none') {
    throw serviceUnavailable(
      'Narration needs a text-to-speech engine. TTS_PROVIDER=none disables it; set TTS_PROVIDER=piper.',
    );
  }

  const result = await generateNarration({
    projectId: id,
    userId: auth.userId,
    storyboardId: input.storyboardId,
    spec: { voiceId: input.voiceId, language: input.language, speed: input.speed },
  });

  ok(res, { narration: result.narration, outcome: result.outcome, warnings: result.warnings });
});

router.get('/:id/narrations', async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);

  const project = await prisma.project.findFirst({
    where: { id, userId: auth.userId, deletedAt: null },
    select: { id: true },
  });
  if (!project) throw notFound('Project not found');

  const rows = await prisma.narration.findMany({
    where: { projectId: id },
    orderBy: { version: 'desc' },
  });
  ok(res, rows.map(toNarrationDetail) satisfies NarrationDetail[]);
});

/**
 * Stream the audio. Guarded by project ownership and by re-reading the stored path from the
 * row rather than trusting anything in the URL.
 */
router.get('/:id/narrations/:narrationId/audio', async (req, res: Response) => {
  const auth = requireAuth(req);
  const params = parseParams(req, z.object({ id: z.uuid(), narrationId: z.uuid() }));

  const row = await prisma.narration.findFirst({
    where: {
      id: params.narrationId,
      projectId: params.id,
      project: { userId: auth.userId, deletedAt: null },
    },
  });
  if (!row) throw notFound('Narration not found for this project');

  let info;
  try {
    info = await stat(row.audioPath);
  } catch {
    throw notFound('The narration audio file is missing from storage');
  }

  const mimeType = row.format === 'mp3' ? 'audio/mpeg' : 'audio/wav';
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
        res.setHeader('Content-Type', mimeType);
        createReadStream(row.audioPath, { start, end }).pipe(res);
        return;
      }
    }
  }

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Length', String(info.size));
  res.setHeader('Content-Type', mimeType);
  createReadStream(row.audioPath).pipe(res);
});

router.delete('/:id/narrations/:narrationId', async (req, res: Response) => {
  const auth = requireAuth(req);
  const params = parseParams(req, z.object({ id: z.uuid(), narrationId: z.uuid() }));

  await deleteNarration({
    projectId: params.id,
    userId: auth.userId,
    narrationId: params.narrationId,
  });
  res.status(204).end();
});

export default router;
