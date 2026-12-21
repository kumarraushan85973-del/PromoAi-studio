/**
 * /api/v1/dashboard - aggregate statistics for the dashboard page.
 * Every number is a real database count; nothing is seeded or estimated.
 */

import { Router, type Response } from 'express';
import { prisma } from '@promoai/database';
import type { DashboardStats, JobStatus, ProjectSummary, ProjectStatus } from '@promoai/shared';
import { authenticate, requireAuth } from '../middleware/auth.middleware.js';
import { ok } from '../lib/respond.js';

const router = Router();
router.use(authenticate);

async function directorySizeSafe(): Promise<number> {
  // Phase 1: storage usage is unknown until uploads exist (Phase 2). Report 0, not an estimate.
  try {
    const aggregate = await prisma.uploadedFile.aggregate({
      where: {},
      _sum: { sizeBytes: true },
    });
    return aggregate._sum.sizeBytes ?? 0;
  } catch {
    return 0;
  }
}

router.get('/stats', async (req, res: Response) => {
  const auth = requireAuth(req);
  const userId = auth.userId;

  const [projectTotal, projectGroups, videoTotal, videoGroups, avatarCount, recentProjects, recentVideos, usedBytes] =
    await Promise.all([
      prisma.project.count({ where: { userId, deletedAt: null } }),
      prisma.project.groupBy({ by: ['status'], where: { userId, deletedAt: null }, _count: { _all: true } }),
      prisma.generatedVideo.count({ where: { project: { userId } } }),
      prisma.generatedVideo.groupBy({ by: ['status'], where: { project: { userId } }, _count: { _all: true } }),
      prisma.aIAvatar.count({ where: { userId } }),
      prisma.project.findMany({
        where: { userId, deletedAt: null },
        orderBy: { updatedAt: 'desc' },
        take: 5,
        select: {
          id: true,
          name: true,
          description: true,
          status: true,
          thumbnailUrl: true,
          sourceType: true,
          createdAt: true,
          updatedAt: true,
          _count: { select: { files: true, scripts: true, storyboards: true, generatedVideos: true } },
        },
      }),
      prisma.generatedVideo.findMany({
        where: { project: { userId } },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: { id: true, title: true, status: true, createdAt: true, projectId: true },
      }),
      directorySizeSafe(),
    ]);

  const byStatus: Record<string, number> = {};
  for (const group of projectGroups) byStatus[group.status] = group._count._all;

  const videoByStatus: Record<string, number> = {};
  for (const group of videoGroups) videoByStatus[group.status] = group._count._all;

  const stats: DashboardStats = {
    projects: { total: projectTotal, byStatus },
    videos: { total: videoTotal, byStatus: videoByStatus },
    avatars: { total: avatarCount },
    storage: { usedBytes },
    recentProjects: recentProjects.map(
      (row): ProjectSummary => ({
        id: row.id,
        name: row.name,
        description: row.description,
        status: row.status as ProjectStatus,
        thumbnailUrl: row.thumbnailUrl,
        sourceType: row.sourceType as ProjectSummary['sourceType'],
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        counts: {
          files: row._count.files,
          scripts: row._count.scripts,
          storyboards: row._count.storyboards,
          videos: row._count.generatedVideos,
        },
      }),
    ),
    recentVideos: recentVideos.map((row) => ({
      id: row.id,
      title: row.title,
      status: row.status as JobStatus,
      createdAt: row.createdAt.toISOString(),
      projectId: row.projectId,
    })),
  };

  ok(res, stats);
});

export default router;
