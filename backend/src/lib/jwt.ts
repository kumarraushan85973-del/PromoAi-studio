/**
 * JWT issuance and verification (jose, HS256).
 * Secrets and lifetimes come from the environment only.
 */

import { SignJWT, jwtVerify, errors as joseErrors, type JWTPayload } from 'jose';
import { getEnv, durationToMs } from '../config/env.js';
import { unauthorized } from './errors.js';
import type { UserRole } from '@promoai/shared';

export interface TokenClaims {
  sub: string;
  email: string;
  role: UserRole;
}

const ISSUER_ALG = 'HS256';

function secretKey(): Uint8Array {
  return new TextEncoder().encode(getEnv().JWT_SECRET);
}

export async function signAccessToken(claims: TokenClaims): Promise<{ token: string; expiresAt: string }> {
  const env = getEnv();
  const ttlMs = durationToMs(env.JWT_EXPIRES_IN);
  const expiresAt = new Date(Date.now() + ttlMs);

  const token = await new SignJWT({ email: claims.email, role: claims.role } satisfies JWTPayload)
    .setProtectedHeader({ alg: ISSUER_ALG, typ: 'JWT' })
    .setSubject(claims.sub)
    .setIssuer(env.JWT_ISSUER)
    .setAudience(env.JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(secretKey());

  return { token, expiresAt: expiresAt.toISOString() };
}

export async function verifyAccessToken(token: string): Promise<TokenClaims> {
  const env = getEnv();
  try {
    const { payload } = await jwtVerify(token, secretKey(), {
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      algorithms: [ISSUER_ALG],
    });

    if (!payload.sub || typeof payload.email !== 'string' || typeof payload.role !== 'string') {
      throw unauthorized('Malformed token claims');
    }

    return {
      sub: payload.sub,
      email: payload.email,
      role: payload.role as UserRole,
    };
  } catch (error) {
    if (error instanceof joseErrors.JWTExpired) {
      throw unauthorized('Session has expired. Please sign in again.');
    }
    if (error instanceof joseErrors.JOSEError) {
      throw unauthorized('Invalid authentication token');
    }
    throw error;
  }
}
