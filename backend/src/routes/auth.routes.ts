/**
 * User auth routes: POST /auth/register, POST /auth/login, GET /auth/me.
 */

import { Router, type Response } from 'express';
import { loginSchema, registerSchema, type PublicUser } from '@promoai/shared';
import { prisma } from '@promoai/database';
import { parseBody } from '../lib/validate.js';
import { hashPassword, verifyPassword, DUMMY_PASSWORD_HASH } from '../lib/password.js';
import { signAccessToken } from '../lib/jwt.js';
import { authenticate, requireAuth } from '../middleware/auth.middleware.js';
import { conflict, unauthorized, serviceUnavailable } from '../lib/errors.js';
import { created, ok } from '../lib/respond.js';
import { createChildLogger } from '../lib/logger.js';

const router = Router();
const logger = createChildLogger('routes:auth');

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: string;
  avatarUrl: string | null;
  createdAt: Date;
}

export function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role as PublicUser['role'],
    avatarUrl: row.avatarUrl,
    createdAt: row.createdAt.toISOString(),
  };
}

router.post('/register', async (req, res: Response) => {
  const input = parseBody(req, registerSchema);

  const existing = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } });
  if (existing) throw conflict('An account with this email already exists');

  const passwordHash = await hashPassword(input.password);
  const user = await prisma.user.create({
    data: { email: input.email, name: input.name, passwordHash },
    select: { id: true, email: true, name: true, role: true, avatarUrl: true, createdAt: true },
  });

  const session = await signAccessToken({ sub: user.id, email: user.email, role: user.role as PublicUser['role'] });
  logger.info({ userId: user.id }, 'user registered');
  created(res, { token: session.token, expiresAt: session.expiresAt, user: toPublicUser(user) });
});

router.post('/login', async (req, res: Response) => {
  const input = parseBody(req, loginSchema);

  const user = await prisma.user.findUnique({ where: { email: input.email } });
  // Always run a comparison so timing does not reveal whether the account exists.
  const valid = await verifyPassword(input.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);

  if (!user || !valid) {
    logger.warn({ email: input.email }, 'failed login attempt');
    throw unauthorized('Invalid email or password');
  }

  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  const session = await signAccessToken({ sub: user.id, email: user.email, role: user.role as PublicUser['role'] });
  logger.info({ userId: user.id }, 'user logged in');

  ok(res, { token: session.token, expiresAt: session.expiresAt, user: toPublicUser(user) });
});

router.get('/me', authenticate, async (req, res: Response) => {
  const auth = requireAuth(req);
  const user = await prisma.user.findUnique({
    where: { id: auth.userId },
    select: { id: true, email: true, name: true, role: true, avatarUrl: true, createdAt: true },
  });
  if (!user) throw serviceUnavailable('Session refers to a user that no longer exists');
  ok(res, toPublicUser(user));
});

export default router;
