/**
 * Prisma client singleton for PromoAI Studio.
 *
 * Prisma 7 specifics:
 *  - the generator is `prisma-client` (ESM output) -> client lives in src/generated/client
 *  - `PrismaClient` REQUIRES a driver adapter; PostgreSQL uses @prisma/adapter-pg
 *  - the connection URL is read from DATABASE_URL, same variable the CLI's prisma.config.ts uses
 *
 * The client is created lazily so importing this module never throws when DATABASE_URL is
 * missing or PostgreSQL is down. Connectivity is reported honestly by checkDatabaseConnection().
 */

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client/client.js';

export * from './generated/client/client.js';

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function buildClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    // Do not throw: the app must boot and report the problem via /health.
    console.warn('[database] DATABASE_URL is not set; queries will fail until it is configured.');
  }
  const adapter = new PrismaPg({
    connectionString:
      connectionString ?? 'postgresql://promoai:promoai@127.0.0.1:5432/promoai?schema=public',
    // Keep the pool small: this is an API process, and Postgres defaults allow 100 conns.
    max: Number(process.env.DATABASE_POOL_MAX ?? 10),
    connectionTimeoutMillis: 5_000,
  });
  return new PrismaClient({
    adapter,
    log: process.env.PRISMA_LOG_QUERIES === 'true' ? ['query', 'warn', 'error'] : ['warn', 'error'],
  });
}

function getClient(): PrismaClient {
  if (!globalForPrisma.prisma) {
    globalForPrisma.prisma = buildClient();
  }
  return globalForPrisma.prisma;
}

/** Lazy proxy so `prisma.user.findMany()` works exactly like a real client instance. */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, property, receiver) {
    const client = getClient();
    const value = Reflect.get(client, property, receiver);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});

export interface DatabaseConnectionStatus {
  connected: boolean;
  detail: string;
  latencyMs?: number;
}

/** Probe the database with a trivial query. Never throws. */
export async function checkDatabaseConnection(): Promise<DatabaseConnectionStatus> {
  const startedAt = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { connected: true, detail: 'PostgreSQL reachable', latencyMs: Date.now() - startedAt };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const firstLine = message.split('\n').find((line) => line.trim().length > 0) ?? 'unknown error';
    return { connected: false, detail: firstLine.trim(), latencyMs: Date.now() - startedAt };
  }
}

export async function disconnectDatabase(): Promise<void> {
  if (!globalForPrisma.prisma) return;
  await globalForPrisma.prisma.$disconnect();
}
