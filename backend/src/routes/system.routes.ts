/**
 * /api/v1/system - capability matrix and settings.
 *
 * The capability matrix is what the UI renders availability from, so a missing engine is
 * always displayed as unavailable with the reason, never as a working feature.
 */

import { Router, type Response } from 'express';
import { appSettingsSchema, type AppSettings, type CapabilityMatrix } from '@promoai/shared';
import { prisma } from '@promoai/database';
import { getEnv } from '../config/env.js';
import { authenticate, requireAuth } from '../middleware/auth.middleware.js';
import { parseBody } from '../lib/validate.js';
import { ok } from '../lib/respond.js';
import { getAIServices } from '../ai/registry.js';
import { queueDepth, QUEUE_NAMES } from '../queue/queues.js';

const router = Router();

router.get('/capabilities', async (_req, res: Response) => {
  const env = getEnv();
  const services = getAIServices();

  const [
    documentAnalyzer,
    githubAnalyzer,
    projectUnderstanding,
    scriptGenerator,
    storyboardGenerator,
    avatarGenerator,
    voiceGenerator,
    videoGenerator,
    analysisQueue,
  ] = await Promise.all([
    services.documentAnalyzer.health(),
    services.githubAnalyzer.health(),
    services.projectUnderstanding.health(),
    services.marketingScriptGenerator.health(),
    services.storyboardGenerator.health(),
    services.avatarGenerator.health(),
    services.voiceGenerator.health(),
    services.videoGenerator.health(),
    queueDepth(QUEUE_NAMES.projectAnalysis),
  ]);

  const matrix: CapabilityMatrix = {
    executionMode: env.AI_EXECUTION_MODE,
    capabilities: {
      // Extraction is always available once the backend runs; understanding needs the LLM.
      documentAnalysis: {
        available: documentAnalyzer.configured,
        provider: documentAnalyzer.provider,
        detail: documentAnalyzer.detail,
      },
      githubAnalysis: {
        available: githubAnalyzer.configured,
        provider: githubAnalyzer.provider,
        detail: githubAnalyzer.detail,
      },
      projectUnderstanding: {
        available: projectUnderstanding.configured,
        provider: projectUnderstanding.provider,
        detail: projectUnderstanding.detail,
      },
      scriptGeneration: { available: scriptGenerator.configured, provider: scriptGenerator.provider, detail: scriptGenerator.detail },
      storyboardGeneration: {
        available: storyboardGenerator.configured,
        provider: storyboardGenerator.provider,
        detail: storyboardGenerator.detail,
      },
      avatarGeneration: { available: avatarGenerator.configured, provider: avatarGenerator.provider, detail: avatarGenerator.detail },
      voiceGeneration: { available: voiceGenerator.configured, provider: voiceGenerator.provider, detail: voiceGenerator.detail },
      videoGeneration: { available: videoGenerator.configured, provider: videoGenerator.provider, detail: videoGenerator.detail },
      backgroundJobs: {
        available: analysisQueue.available,
        provider: analysisQueue.available ? 'bullmq' : null,
        detail: analysisQueue.available
          ? `Redis reachable. Analysis queue: ${JSON.stringify(analysisQueue.counts)}`
          : (analysisQueue.reason ?? 'Redis unavailable'),
      },
    },
  };

  ok(res, matrix);
});

const DEFAULT_SETTINGS: AppSettings = {
  executionMode: 'LOCAL',
  theme: 'dark',
  defaultLanguage: 'en',
  defaultAspectRatio: '16:9',
  telemetryEnabled: false,
};

router.get('/settings', authenticate, async (req, res: Response) => {
  const auth = requireAuth(req);
  const user = await prisma.user.findUnique({ where: { id: auth.userId }, select: { settings: true } });
  const stored = (user?.settings ?? {}) as Partial<AppSettings>;
  ok(res, { ...DEFAULT_SETTINGS, executionMode: getEnv().AI_EXECUTION_MODE, ...stored });
});

router.put('/settings', authenticate, async (req, res: Response) => {
  const auth = requireAuth(req);
  const input = parseBody(req, appSettingsSchema);
  await prisma.user.update({ where: { id: auth.userId }, data: { settings: input } });
  ok(res, input);
});

export default router;
