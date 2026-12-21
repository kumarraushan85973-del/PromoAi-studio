/**
 * Environment configuration with validation.
 *
 * Every external endpoint is an environment variable (Global Rule 12).
 * The app validates its own configuration at boot and EXPOSES what it lacks through
 * /health instead of silently pretending the capability exists (Global Rules 10-11).
 */

import { z } from 'zod';
import dotenv from 'dotenv';

// Load .env from the backend workspace root (or the current working directory).
// Values already present in process.env win, so container/orchestrator config is respected.
dotenv.config();

const booleanish = z
  .enum(['true', 'false', '1', '0'])
  .default('false')
  .transform((v) => v === 'true' || v === '1');

const optionalUrl = z
  .string()
  .trim()
  .transform((v) => (v === '' ? undefined : v))
  .refine((v) => v === undefined || /^https?:\/\/.+/.test(v), 'Must be a valid http(s) URL')
  .optional();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('127.0.0.1'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  REDIS_URL: z.string().default('redis://127.0.0.1:6379'),

  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_ISSUER: z.string().default('promoai-studio'),
  JWT_AUDIENCE: z.string().default('promoai-studio-web'),
  JWT_EXPIRES_IN: z.string().default('7d'),

  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(15 * 60 * 1000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),

  AI_EXECUTION_MODE: z.enum(['LOCAL', 'REMOTE_GPU']).default('LOCAL'),

  // LLM (Ollama-compatible)
  LLM_PROVIDER: z.enum(['ollama', 'openai-compatible', 'none']).default('ollama'),
  LLM_BASE_URL: z.string().default('http://127.0.0.1:11434'),
  LLM_MODEL: z.string().default('qwen2.5:3b'),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),

  // Phase 2 - Project Intelligence. A token is optional and only raises the rate limit.
  GITHUB_TOKEN: z.string().trim().optional(),

  // Phase 4 - Voice narration. Piper runs on the CPU; the model file must be present.
  TTS_PROVIDER: z.enum(['piper', 'none']).default('piper'),
  /** Interpreter that has piper-tts installed. Empty means "try python / py". */
  TTS_PYTHON_PATH: z.string().trim().default(''),
  /** Directory holding Piper `.onnx` voice models. */
  TTS_MODEL_DIR: z.string().default('./storage/models/piper'),
  /** Default Piper voice id (without the .onnx suffix). */
  TTS_VOICE: z.string().trim().default('en_US-lessac-medium'),

  // Remote GPU / ComfyUI endpoints (empty => adapter reports not_configured)
  COMFYUI_BASE_URL: optionalUrl,
  REMOTE_GPU_BASE_URL: optionalUrl,
  AI_ENGINE_BASE_URL: optionalUrl,

  FFMPEG_PATH: z.string().default('ffmpeg'),
  FFPROBE_PATH: z.string().default('ffprobe'),

  STORAGE_ROOT: z.string().default('./storage'),
  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(50 * 1024 * 1024),
  /** Ceiling for the text a single analysis reads from an archive or repository. */
  MAX_ANALYSIS_BYTES: z.coerce.number().int().positive().default(20 * 1024 * 1024),

  QUEUE_ENABLED: booleanish,
});

export type Env = z.infer<typeof envSchema>;

export interface EnvLoadResult {
  env: Env;
  /** Non-fatal configuration problems, reported by /health. */
  warnings: string[];
}

/** Development-only fallback so a fresh clone boots without a .env; NEVER used in production. */
const DEV_JWT_FALLBACK = 'dev-only-insecure-secret-change-me-please-32';

export function loadEnv(source: NodeJS.ProcessEnv = process.env): EnvLoadResult {
  const warnings: string[] = [];
  const input: Record<string, unknown> = { ...source };

  if (!input.JWT_SECRET) {
    if (source.NODE_ENV === 'production') {
      throw new Error('JWT_SECRET is required in production');
    }
    input.JWT_SECRET = DEV_JWT_FALLBACK;
    warnings.push('JWT_SECRET not set; using an insecure development secret.');
  }
  if (!input.DATABASE_URL) {
    input.DATABASE_URL = 'postgresql://promoai:promoai@127.0.0.1:5432/promoai?schema=public';
    warnings.push('DATABASE_URL not set; using the default local development URL.');
  }

  const parsed = envSchema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }

  const env = parsed.data;
  if (env.NODE_ENV === 'production' && env.JWT_SECRET === DEV_JWT_FALLBACK) {
    throw new Error('Refusing to start in production with the development JWT secret');
  }

  return { env, warnings };
}

let cached: EnvLoadResult | null = null;

/** Lazily loaded, memoised environment. */
export function getEnv(): Env {
  cached ??= loadEnv();
  return cached.env;
}

export function getEnvWarnings(): string[] {
  cached ??= loadEnv();
  return cached.warnings;
}

/** Parse the comma-separated CORS allow-list. */
export function corsOrigins(env: Env): string[] {
  return env.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

/** Convert `7d` / `12h` / `30m` / `45s` / raw seconds to milliseconds. */
export function durationToMs(value: string): number {
  const match = /^(\d+)\s*(ms|s|m|h|d)?$/i.exec(value.trim());
  if (!match) throw new Error(`Invalid duration string: ${value}`);
  const amount = Number(match[1]);
  const unit = (match[2] ?? 's').toLowerCase();
  const multipliers: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  return amount * (multipliers[unit] ?? 1000);
}
