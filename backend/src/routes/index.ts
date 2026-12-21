/**
 * API v1 router: mounts every feature router under a single versioned prefix.
 */

import { Router } from 'express';
import authRoutes from './auth.routes.js';
import projectRoutes from './projects.routes.js';
import projectIntelligenceRoutes from './project-intelligence.routes.js';
import scriptRoutes from './scripts.routes.js';
import narrationRoutes from './narrations.routes.js';
import renderRoutes from './render.routes.js';
import dashboardRoutes from './dashboard.routes.js';
import avatarRoutes from './avatars.routes.js';
import videoRoutes from './videos.routes.js';
import systemRoutes from './system.routes.js';
import { authRateLimiter } from '../middleware/rate-limit.middleware.js';

const router = Router();

router.use('/auth', authRateLimiter(), authRoutes);
// Mounted before /projects so the upload route can take a raw body before any JSON parsing.
//
// renderRoutes comes first among the /projects routers because the video-stream route accepts the
// token as a query parameter (a <video> element cannot send a header), and the other routers
// authenticate every request that passes through them - they would 401 the media request before it
// ever reached its own handler. Paths do not overlap: /:id/videos* here, /:id/files and
// /:id/analysis* there.
router.use('/projects', renderRoutes);
router.use('/projects', projectIntelligenceRoutes);
router.use('/projects', scriptRoutes);
router.use('/projects', narrationRoutes);
router.use('/projects', projectRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/avatars', avatarRoutes);
router.use('/videos', videoRoutes);
router.use('/system', systemRoutes);

export default router;
