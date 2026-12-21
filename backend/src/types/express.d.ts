/**
 * Express type augmentation: `req.id` (request id) and `req.auth` (authenticated principal).
 */

import type { UserRole } from '@promoai/shared';

declare global {
  namespace Express {
    interface AuthPrincipal {
      userId: string;
      email: string;
      role: UserRole;
    }

    interface Request {
      id: string;
      auth?: AuthPrincipal;
    }
  }
}

export {};
