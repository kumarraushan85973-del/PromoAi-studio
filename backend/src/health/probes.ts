/**
 * Health probes for every external subsystem.
 *
 * IMPORTANT: each probe reports the truth. A subsystem that is not installed or not
 * configured returns `not_configured` / `unavailable` with the reason — never a fake `ok`.
 */

import { spawn } from 'node:child_process';
import { access, constants } from 'node:fs/promises';
import type { HealthComponent, HealthState } from '@promoai/shared';
import { checkDatabaseConnection } from '@promoai/database';
import { getEnv } from '../config/env.js';
import { checkRedis, redisConfigured } from '../queue/connection.js';

const PROBE_TIMEOUT_MS = 2500;

/** Run a command capturing stdout; rejects on non-zero exit or timeout. */
export function runCommand(
  command: string,
  args: string[],
  timeoutMs = PROBE_TIMEOUT_MS,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const child = spawn(command, args, { windowsHide: true, shell: false });
    let stdout = '';
    let stderr = '';

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error(`Timed out after ${timeoutMs}ms running ${command}`));
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on('error', (error: NodeJS.ErrnoException) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(
        new Error(
          error.code === 'ENOENT'
            ? `Executable not found on PATH: ${command}`
            : `${command} failed: ${error.message}`,
        ),
      );
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${command} exited with code ${code}: ${stderr.trim().split('\n')[0] ?? ''}`));
    });
  });
}

export interface MediaToolInfo {
  available: boolean;
  version: string | null;
  path: string;
  detail: string;
}

/** Probe ffmpeg/ffprobe. Used by health now and by the video engine in Phase 5. */
export async function probeMediaTool(binary: string): Promise<MediaToolInfo> {
  try {
    const { stdout } = await runCommand(binary, ['-version']);
    const firstLine = stdout.split('\n')[0]?.trim() ?? '';
    const versionMatch = /version\s+(\S+)/.exec(firstLine);
    return {
      available: true,
      version: versionMatch?.[1] ?? null,
      path: binary,
      detail: firstLine,
    };
  } catch (error) {
    return {
      available: false,
      version: null,
      path: binary,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Probe an Ollama-compatible endpoint and list installed models. */
export async function probeLlm(): Promise<HealthComponent> {
  const env = getEnv();
  const state = (component: HealthComponent): HealthComponent => component;

  if (env.LLM_PROVIDER === 'none') {
    return { name: 'llm', state: 'not_configured', detail: 'LLM_PROVIDER=none (generation disabled)' };
  }

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(`${env.LLM_BASE_URL.replace(/\/$/, '')}/api/tags`, {
      signal: controller.signal,
    });
    const latencyMs = Date.now() - startedAt;
    if (!response.ok) {
      return state({
        name: 'llm',
        state: 'unavailable',
        detail: `LLM endpoint responded ${response.status}`,
        latencyMs,
        meta: { endpoint: env.LLM_BASE_URL },
      });
    }
    const payload = (await response.json()) as { models?: Array<{ name?: string }> };
    const models = (payload.models ?? [])
      .map((model) => model.name)
      .filter((name): name is string => typeof name === 'string');

    const modelInstalled = models.includes(env.LLM_MODEL);
    const healthy: HealthState = modelInstalled ? 'ok' : 'degraded';
    return state({
      name: 'llm',
      state: healthy,
      detail: modelInstalled
        ? `Connected. Model ${env.LLM_MODEL} installed.`
        : `Connected, but model ${env.LLM_MODEL} is not installed. Run: ollama pull ${env.LLM_MODEL}`,
      latencyMs,
      meta: { endpoint: env.LLM_BASE_URL, provider: env.LLM_PROVIDER, configuredModel: env.LLM_MODEL, models },
    });
  } catch (error) {
    return state({
      name: 'llm',
      state: 'unavailable',
      detail:
        error instanceof Error
          ? `Cannot reach ${env.LLM_BASE_URL}: ${error.message}`
          : 'Cannot reach the LLM endpoint',
      latencyMs: Date.now() - startedAt,
      meta: { endpoint: env.LLM_BASE_URL },
    });
  } finally {
    clearTimeout(timer);
  }
}

/** Probe an HTTP endpoint (ComfyUI, remote GPU, AI engine) with /system_stats or root. */
export async function probeHttpEndpoint(
  name: string,
  baseUrl: string | undefined,
  path = '/',
): Promise<HealthComponent> {
  if (!baseUrl) {
    return {
      name,
      state: 'not_configured',
      detail: 'Endpoint not configured. Set the corresponding *_BASE_URL environment variable.',
    };
  }
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, '')}${path}`, { signal: controller.signal });
    return {
      name,
      state: response.ok ? 'ok' : 'degraded',
      detail: `Reachable (HTTP ${response.status})`,
      latencyMs: Date.now() - startedAt,
      meta: { endpoint: baseUrl },
    };
  } catch (error) {
    return {
      name,
      state: 'unavailable',
      detail: error instanceof Error ? `Cannot reach ${baseUrl}: ${error.message}` : 'Unreachable',
      latencyMs: Date.now() - startedAt,
      meta: { endpoint: baseUrl },
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeDatabase(): Promise<HealthComponent> {
  const result = await checkDatabaseConnection();
  if (!result.connected) {
    return {
      name: 'database',
      state: 'unavailable',
      detail: `${result.detail} - run: docker compose -f infrastructure/docker-compose.yml up -d postgres`,
      latencyMs: result.latencyMs,
    };
  }
  return {
    name: 'database',
    state: 'ok',
    detail: 'PostgreSQL reachable',
    latencyMs: result.latencyMs,
  };
}

export async function probeRedis(): Promise<HealthComponent> {
  const result = await checkRedis();
  if (!redisConfigured()) {
    return { name: 'redis', state: 'not_configured', detail: result.detail };
  }
  return {
    name: 'redis',
    state: result.connected ? 'ok' : 'unavailable',
    detail: result.detail,
    latencyMs: result.latencyMs,
  };
}

export async function probeStorage(): Promise<HealthComponent> {
  const env = getEnv();
  try {
    await access(env.STORAGE_ROOT, constants.W_OK);
    return { name: 'storage', state: 'ok', detail: `Writable: ${env.STORAGE_ROOT}` };
  } catch {
    return {
      name: 'storage',
      state: 'unavailable',
      detail: `Storage root is missing or not writable: ${env.STORAGE_ROOT}`,
    };
  }
}

/** Collect every component probe concurrently. */
export async function collectHealthComponents(): Promise<HealthComponent[]> {
  const env = getEnv();
  const results = await Promise.all([
    probeDatabase(),
    probeRedis(),
    probeLlm(),
    probeMediaTool(env.FFMPEG_PATH).then(
      (info): HealthComponent => ({
        name: 'ffmpeg',
        state: info.available ? 'ok' : 'unavailable',
        detail: info.available ? info.detail : info.detail,
        meta: { version: info.version, path: info.path },
      }),
    ),
    probeMediaTool(env.FFPROBE_PATH).then(
      (info): HealthComponent => ({
        name: 'ffprobe',
        state: info.available ? 'ok' : 'unavailable',
        detail: info.available ? info.detail : info.detail,
        meta: { version: info.version, path: info.path },
      }),
    ),
    probeHttpEndpoint('comfyui', env.COMFYUI_BASE_URL, '/system_stats'),
    probeHttpEndpoint('remote-gpu', env.REMOTE_GPU_BASE_URL, '/health'),
    probeHttpEndpoint('ai-engine', env.AI_ENGINE_BASE_URL, '/health'),
    probeStorage(),
  ]);
  return results;
}

/** Overall state: any `unavailable` core dependency makes the service `degraded`. */
export function aggregateHealth(components: HealthComponent[]): HealthState {
  const CORE = new Set(['database']);
  if (components.some((c) => c.state === 'unavailable' && CORE.has(c.name))) return 'degraded';
  if (components.some((c) => c.state === 'unavailable' || c.state === 'degraded')) return 'degraded';
  return 'ok';
}
