/**
 * /api/v1/avatars - AI presenter library, now with a real CPU render path.
 *
 * A presenter definition can be turned into a portrait (a real PNG, drawn from the description)
 * and animated against a project's narration. The portrait is an illustration rather than a
 * photoreal AI portrait, and the animation is audio-reactive rather than lip-synced; both facts
 * are carried in the responses instead of being glossed over.
 */

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Router, type Response } from 'express';
import { z } from 'zod';
import { createAvatarSchema, type AvatarSummary, type GenerationOutcome } from '@promoai/shared';
import { prisma } from '@promoai/database';
import { authenticate, authenticateMedia, requireAuth } from '../middleware/auth.middleware.js';
import { parseBody, parseParams } from '../lib/validate.js';
import { created, noContent, ok } from '../lib/respond.js';
import { badRequest, notFound } from '../lib/errors.js';
import { getEnv } from '../config/env.js';
import { getAIServices } from '../ai/registry.js';
import { outcomeOf } from '../ai/adapters/helpers.js';

const router = Router();

const idParam = z.object({ id: z.uuid('Avatar id must be a UUID') });

const avatarSelect = {
  id: true,
  name: true,
  gender: true,
  appearance: true,
  outfit: true,
  background: true,
  previewImageUrl: true,
  previewPath: true,
  status: true,
  consentConfirmed: true,
  provider: true,
  createdAt: true,
} as const;

type AvatarRow = {
  id: string;
  name: string;
  gender: string;
  appearance: string;
  outfit: string;
  background: string;
  previewImageUrl: string | null;
  previewPath: string | null;
  status: string;
  consentConfirmed: boolean;
  provider: string | null;
  createdAt: Date;
};

function toSummary(row: AvatarRow): AvatarSummary {
  const portrait = row.previewImageUrl ?? row.previewPath;
  return {
    id: row.id,
    name: row.name,
    gender: row.gender,
    appearance: row.appearance,
    outfit: row.outfit,
    background: row.background,
    previewUrl: portrait ? `/api/v1/avatars/${row.id}/portrait` : null,
    status: row.status as AvatarSummary['status'],
    createdAt: row.createdAt.toISOString(),
    provider: row.provider,
  };
}

router.get('/', authenticate, async (req, res: Response) => {
  const auth = requireAuth(req);
  const rows = await prisma.aIAvatar.findMany({
    where: { userId: auth.userId },
    select: avatarSelect,
    orderBy: { createdAt: 'desc' },
  });
  ok(res, rows.map(toSummary));
});

router.post('/', authenticate, async (req, res: Response) => {
  const auth = requireAuth(req);
  const input = parseBody(req, createAvatarSchema);

  const services = getAIServices();
  const health = await services.avatarGenerator.health();

  const row = await prisma.aIAvatar.create({
    data: {
      userId: auth.userId,
      name: input.name,
      gender: input.gender.toUpperCase() as 'MALE' | 'FEMALE' | 'NONBINARY',
      appearance: input.appearance,
      outfit: input.outfit,
      background: input.background,
      previewPath: input.portraitFilePath ?? null,
      // A real engine is selected at runtime; if it cannot render, this stays UNAVAILABLE.
      status: 'UNAVAILABLE', // set AVAILABLE only after a portrait really exists
      provider: health.provider,
      consentConfirmed: input.consentConfirmed,
      consentRecordedAt: input.consentConfirmed ? new Date() : null,
    },
    select: avatarSelect,
  });

  created(res, toSummary(row));
});

/**
 * Render the portrait for a stored presenter.
 *
 * Refuses without a consent record: generating a likeness of a person is exactly the step that
 * requires one, and it must not be possible to skip it through the API.
 */
router.post('/:id/portrait', authenticate, async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);

  const row = await prisma.aIAvatar.findFirst({ where: { id, userId: auth.userId } });
  if (!row) throw notFound('Presenter not found');
  if (!row.consentConfirmed) {
    throw badRequest(
      'This presenter has no consent record, so no portrait will be generated. Confirm consent first.',
    );
  }

  const env = getEnv();
  const avatarGenerator = getAIServices().avatarGenerator;

  const outputPath = resolve(env.STORAGE_ROOT, 'presenters', auth.userId, `${row.id}.png`);
  const result = await avatarGenerator.generatePortrait({
    spec: {
      gender: row.gender.toLowerCase() as 'male' | 'female' | 'nonbinary',
      appearance: row.appearance,
      outfit: row.outfit,
      background: row.background,
    },
    outputPath,
    context: { userId: auth.userId },
  });

  if (result.status !== 'completed' || !result.output) {
    const outcome: GenerationOutcome = outcomeOf(result);
    await prisma.aIAvatar.update({
      where: { id: row.id },
      data: { status: 'UNAVAILABLE', provider: result.provider },
    });
    // HTTP stays 200: `outcome.reason` explains why nothing was produced.
    return ok(res, { avatar: toSummary({ ...row, status: 'UNAVAILABLE' }), outcome });
  }

  const updated = await prisma.aIAvatar.update({
    where: { id: row.id },
    data: {
      previewPath: result.output.imagePath,
      status: 'AVAILABLE',
      provider: result.provider,
    },
    select: avatarSelect,
  });

  ok(res, {
    avatar: toSummary(updated),
    outcome: outcomeOf(result),
    warnings: result.warnings ?? [],
    dimensions: { width: result.output.width, height: result.output.height },
  });
});

/** Serve the rendered portrait. Same token rule as video media, so <img> can load it. */
router.get('/:id/portrait', authenticateMedia, async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);

  const row = await prisma.aIAvatar.findFirst({ where: { id, userId: auth.userId } });
  if (!row?.previewPath) throw notFound('No portrait has been rendered for this presenter');

  let info;
  try {
    info = await stat(row.previewPath);
  } catch {
    throw notFound('The portrait file is missing from storage');
  }

  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Content-Length', String(info.size));
  res.setHeader('Cache-Control', 'no-cache');
  createReadStream(row.previewPath).pipe(res);
});

/** The presenter's palette and filter, exposed so the UI can explain how the image is drawn. */
router.get('/:id/portrait/source', authenticate, async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);

  const row = await prisma.aIAvatar.findFirst({ where: { id, userId: auth.userId } });
  if (!row) throw notFound('Presenter not found');

  const path = resolve(getEnv().STORAGE_ROOT, 'presenters', auth.userId, `${row.id}.png`);
  const exists = await stat(path).then(
    () => true,
    () => false,
  );
  ok(res, { portraitPath: exists ? path : null, provider: row.provider, status: row.status });
});

router.delete('/:id', authenticate, async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);

  const existing = await prisma.aIAvatar.findFirst({
    where: { id, userId: auth.userId },
    select: { id: true, previewPath: true },
  });
  if (!existing) throw notFound('Presenter not found');

  await prisma.aIAvatar.delete({ where: { id } });
  noContent(res);
});

export default router;
