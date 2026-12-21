/**
 * Password hashing (bcrypt, cost 12) and email comparison helpers.
 */

import bcrypt from 'bcryptjs';

const BCRYPT_COST = 12;

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_COST);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  try {
    return await bcrypt.compare(plain, hash);
  } catch {
    return false;
  }
}

/**
 * Constant-ish-time login guard: when the account does not exist we still perform a
 * bcrypt comparison against a dummy hash so response timing does not reveal account existence.
 */
export const DUMMY_PASSWORD_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKcEe.fK5kWmML57WZuIyp8yUQtW8x6Q2Z0k.';
