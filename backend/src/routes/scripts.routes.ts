/**
 * /api/v1/projects/:id/scripts and /api/v1/projects/:id/storyboards - Phase 3.
 *
 * A script can only be written from a completed analysis, and a storyboard can only be built
 * from an approved script. That chain is enforced in the service, not just the UI, so the
 * renderer can never be handed content the user has not signed off.
 *
 * Generation is synchronous, like Phase 2 analysis: HTTP stays 200 and the response body
 * carries the honest outcome (`completed`, `not_configured`, `failed`) with its reason.
 */

import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  generateScriptSchema,
  generateStoryboardSchema,
  updateScriptSchema,
  type ScriptDetail,
  type StoryboardDetail,
} from '@promoai/shared';
import { prisma } from '@promoai/database';
import { getEnv } from '../config/env.js';
import { authenticate, requireAuth } from '../middleware/auth.middleware.js';
import { parseBody, parseParams } from '../lib/validate.js';
import { created, ok } from '../lib/respond.js';
import { notFound, serviceUnavailable } from '../lib/errors.js';
import {
  approveScript,
  approveStoryboard,
  generateScript,
  generateStoryboard,
  toScriptDetail,
  toStoryboardDetail,
  updateScript,
} from '../services/script.service.js';

const router = Router();
router.use(authenticate);

const idParam = z.object({ id: z.uuid('Project id must be a UUID') });

/** Script generation is LLM work; refuse fast when the LLM is switched off entirely. */
function requireLlm(): void {
  if (getEnv().LLM_PROVIDER === 'none') {
    throw serviceUnavailable(
      'Script generation needs an LLM. LLM_PROVIDER=none disables it; set LLM_PROVIDER=ollama.',
    );
  }
}

// ---------------------------------------------------------------------------
// Scripts
// ---------------------------------------------------------------------------

/** Generate a new script version from the latest (or a specified) completed analysis. */
router.post('/:id/scripts', async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);
  const input = parseBody(req, generateScriptSchema);
  requireLlm();

  const result = await generateScript({
    projectId: id,
    userId: auth.userId,
    config: input.config,
    analysisId: input.analysisId,
  });

  // No script row exists for an unsuccessful run: the outcome explains why.
  ok(res, {
    script: result.script,
    outcome: result.outcome,
    warnings: result.warnings,
  });
});

router.get('/:id/scripts', async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);

  const project = await prisma.project.findFirst({
    where: { id, userId: auth.userId, deletedAt: null },
    select: { id: true },
  });
  if (!project) throw notFound('Project not found');

  const rows = await prisma.marketingScript.findMany({
    where: { projectId: id },
    orderBy: { version: 'desc' },
  });
  ok(res, rows.map(toScriptDetail) satisfies ScriptDetail[]);
});

router.get('/:id/scripts/:scriptId', async (req, res: Response) => {
  const auth = requireAuth(req);
  const params = parseParams(req, z.object({ id: z.uuid(), scriptId: z.uuid() }));

  const row = await prisma.marketingScript.findFirst({
    where: {
      id: params.scriptId,
      projectId: params.id,
      project: { userId: auth.userId, deletedAt: null },
    },
  });
  if (!row) throw notFound('Script not found for this project');
  ok(res, toScriptDetail(row) satisfies ScriptDetail);
});

/** Edit an unapproved script before approving it. */
router.patch('/:id/scripts/:scriptId', async (req, res: Response) => {
  const auth = requireAuth(req);
  const params = parseParams(req, z.object({ id: z.uuid(), scriptId: z.uuid() }));
  const changes = parseBody(req, updateScriptSchema);

  const script = await updateScript({
    projectId: params.id,
    userId: auth.userId,
    scriptId: params.scriptId,
    changes,
  });
  ok(res, script);
});

router.post('/:id/scripts/:scriptId/approve', async (req, res: Response) => {
  const auth = requireAuth(req);
  const params = parseParams(req, z.object({ id: z.uuid(), scriptId: z.uuid() }));

  const script = await approveScript({
    projectId: params.id,
    userId: auth.userId,
    scriptId: params.scriptId,
  });
  ok(res, script);
});

// ---------------------------------------------------------------------------
// Storyboards
// ---------------------------------------------------------------------------

/** Build a storyboard from an approved script. Rejected (400) if the script is not approved. */
router.post('/:id/storyboards', async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);
  const input = parseBody(req, generateStoryboardSchema);
  requireLlm();

  const result = await generateStoryboard({
    projectId: id,
    userId: auth.userId,
    scriptId: input.scriptId,
    config: input.config,
  });

  ok(res, { storyboard: result.storyboard, outcome: result.outcome });
});

router.get('/:id/storyboards', async (req, res: Response) => {
  const auth = requireAuth(req);
  const { id } = parseParams(req, idParam);

  const project = await prisma.project.findFirst({
    where: { id, userId: auth.userId, deletedAt: null },
    select: { id: true },
  });
  if (!project) throw notFound('Project not found');

  const rows = await prisma.storyboard.findMany({
    where: { projectId: id },
    orderBy: { version: 'desc' },
  });
  ok(res, rows.map((row) => toStoryboardDetail(row)) satisfies StoryboardDetail[]);
});

router.get('/:id/storyboards/:storyboardId', async (req, res: Response) => {
  const auth = requireAuth(req);
  const params = parseParams(req, z.object({ id: z.uuid(), storyboardId: z.uuid() }));

  const row = await prisma.storyboard.findFirst({
    where: {
      id: params.storyboardId,
      projectId: params.id,
      project: { userId: auth.userId, deletedAt: null },
    },
  });
  if (!row) throw notFound('Storyboard not found for this project');
  ok(res, toStoryboardDetail(row) satisfies StoryboardDetail);
});

router.post('/:id/storyboards/:storyboardId/approve', async (req, res: Response) => {
  const auth = requireAuth(req);
  const params = parseParams(req, z.object({ id: z.uuid(), storyboardId: z.uuid() }));

  const storyboard = await approveStoryboard({
    projectId: params.id,
    userId: auth.userId,
    storyboardId: params.storyboardId,
  });
  ok(res, storyboard);
});

export default router;
