/**
 * Health endpoints.
 *
 *  GET /health        liveness - always 200 if the process is up
 *  GET /health/ready  readiness - 200 when the database is reachable, 503 otherwise
 *  GET /health/full   full component report (database, redis, llm, ffmpeg, rfprobe, gpu endpoints)
 */

import { Router, type Response } from 'express';
import type { HealthComponent, HealthReport } from '@promoai/shared';
import { PRODUCT } from '@promoai/shared';
import { getEnv } from '../config/env.js';
import {
  aggregateHealth,
  collectHealthComponents,
  probeDatabase,
} from '../health/probes.js';
import { ok } from '../lib/respond.js';

const router = Router();

function buildReport(status: HealthReport['status'], components: HealthComponent[]): HealthReport {
  const env = getEnv();
  return {
    status,
    service: PRODUCT.name,
    version: PRODUCT.version,
    executionMode: env.AI_EXECUTION_MODE,
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    components,
  };
}

router.get('/', (_req, res: Response) => {
  res.status(200).json({
    ok: true,
    data: { status: 'ok', service: PRODUCT.name, version: PRODUCT.version, uptimeSeconds: Math.round(process.uptime()) },
  });
});

router.get('/ready', async (_req, res: Response) => {
  const database = await probeDatabase();
  const ready = database.state === 'ok';
  res.status(ready ? 200 : 503).json({
    ok: ready,
    data: buildReport(ready ? 'ok' : 'degraded', [database]),
  });
});

router.get('/full', async (_req, res: Response) => {
  const components = await collectHealthComponents();
  const status = aggregateHealth(components);
  ok(res, buildReport(status, components));
});

export default router;
