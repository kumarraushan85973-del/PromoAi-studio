/**
 * Idempotent seed script.
 *
 * Creates one demo account and a couple of projects so the dashboard has real rows to render.
 * It creates nothing that pretends to be AI output: no scripts, no storyboards, no videos.
 *
 * Run: npm run db:seed
 */

import 'dotenv/config';
// Reuse the application's configured client (Prisma 7 requires a driver adapter).
import { prisma, disconnectDatabase } from '../src/index.js';
import bcrypt from 'bcryptjs';

const DEMO_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'demo@promoai.studio';
const DEMO_PASSWORD = process.env.SEED_ADMIN_PASSWORD ?? 'PromoAI2025!';

async function main(): Promise<void> {
  console.log(`[seed] target database: ${maskUrl(process.env.DATABASE_URL)}`);

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);

  const user = await prisma.user.upsert({
    where: { email: DEMO_EMAIL },
    update: {},
    create: {
      email: DEMO_EMAIL,
      name: 'Demo User',
      passwordHash,
      role: 'USER',
      settings: {
        executionMode: process.env.AI_EXECUTION_MODE === 'REMOTE_GPU' ? 'REMOTE_GPU' : 'LOCAL',
        theme: 'dark',
        defaultLanguage: 'en',
        defaultAspectRatio: '16:9',
        telemetryEnabled: false,
      },
    },
  });
  console.log(`[seed] user ready: ${user.email} (${user.id})`);

  const existing = await prisma.project.count({ where: { userId: user.id } });
  if (existing === 0) {
    const sample = await prisma.project.create({
      data: {
        userId: user.id,
        name: 'PromoAI Studio Walkthrough',
        description:
          'Sample project created by the seed script. Upload documentation or connect a GitHub repository in Phase 2 to analyse it.',
        status: 'DRAFT',
        sourceType: 'DESCRIPTION',
      },
    });
    await prisma.project.create({
      data: {
        userId: user.id,
        name: 'Invoice Automation SaaS',
        description: 'Internal placeholder project used to exercise project listing and search.',
        status: 'DRAFT',
        sourceType: 'DESCRIPTION',
      },
    });
    console.log(`[seed] created sample project ${sample.id}`);
  } else {
    console.log(`[seed] user already has ${existing} project(s); skipped project creation`);
  }

  console.log('[seed] done. No AI artefacts were seeded (none exist in Phase 1).');
}

function maskUrl(url: string | undefined): string {
  if (!url) return '(DATABASE_URL not set)';
  try {
    const parsed = new URL(url);
    if (parsed.password) parsed.password = '***';
    return parsed.toString();
  } catch {
    return '(unparseable DATABASE_URL)';
  }
}

main()
  .catch((error) => {
    console.error('[seed] failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase();
  });
