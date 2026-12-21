#!/usr/bin/env node
/**
 * Environment preflight check: reports what is configured, what is reachable and what is
 * missing, before you start the stack. Never installs or downloads anything.
 *
 * Usage: npm run check:env
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const results = [];

function record(label, level, detail) {
  results.push({ label, level, detail });
}

function readEnvFile(file) {
  if (!existsSync(file)) return {};
  const out = {};
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return out;
}

function tryCommand(command, args) {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10_000,
    }).trim();
  } catch {
    return null;
  }
}

/** Locate the installed npm and read its version from package.json (no process spawn). */
function readNpmVersion() {
  if (process.env.npm_config_user_agent) {
    const match = /npm\/(\S+)/.exec(process.env.npm_config_user_agent);
    if (match?.[1]) return match[1];
  }
  const candidates = [
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'package.json'),
    ...(process.env.PATH ?? '')
      .split(path.delimiter)
      .filter(Boolean)
      .map((dir) => path.join(dir, 'node_modules', 'npm', 'package.json')),
  ];
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      const manifest = JSON.parse(readFileSync(candidate, 'utf8'));
      if (typeof manifest.version === 'string') return manifest.version;
    } catch {
      // keep looking
    }
  }
  return null;
}

async function main() {
  // Toolchain
  record('Node.js', 'info', process.version);
  // Spawning npm.cmd is blocked on modern Node (EINVAL hardening), so read its manifest.
  const npmVersion = readNpmVersion();
  record('npm', npmVersion ? 'info' : 'fail', npmVersion ?? 'not found');

  const ffmpeg = tryCommand('ffmpeg', ['-version']);
  record(
    'FFmpeg',
    ffmpeg ? 'ok' : 'fail',
    ffmpeg ? (ffmpeg.split('\n')[0] ?? '').slice(0, 60) : 'not found on PATH',
  );

  // Config files
  const backendEnv = readEnvFile(path.join(root, 'backend', '.env'));
  const frontendEnv = readEnvFile(path.join(root, 'frontend', '.env.local'));
  record(
    'backend/.env',
    Object.keys(backendEnv).length ? 'ok' : 'warn',
    Object.keys(backendEnv).length ? 'present' : 'missing - copy backend/.env.example',
  );
  record(
    'frontend/.env.local',
    Object.keys(frontendEnv).length ? 'ok' : 'warn',
    Object.keys(frontendEnv).length ? 'present' : 'missing - copy frontend/.env.example',
  );

  // Database
  const dbUrl = backendEnv.DATABASE_URL ?? '(not set)';
  record('DATABASE_URL', backendEnv.DATABASE_URL ? 'info' : 'fail', dbUrl.replace(/:[^:@/]+@/, ':***@'));

  // LLM
  const llmUrl = (backendEnv.LLM_BASE_URL ?? 'http://127.0.0.1:11434').replace(/\/$/, '');
  try {
    const res = await fetch(`${llmUrl}/api/tags`, { signal: AbortSignal.timeout(4000) });
    const payload = await res.json();
    const models = (payload.models ?? []).map((m) => m.name);
    const wanted = backendEnv.LLM_MODEL ?? '';
    record(
      'Ollama',
      models.includes(wanted) ? 'ok' : 'warn',
      models.includes(wanted)
        ? `${models.length} model(s); ${wanted} installed`
        : `reachable; models: ${models.join(', ') || 'none'}; wanted ${wanted}`,
    );
  } catch {
    record('Ollama', 'warn', `unreachable at ${llmUrl} (text analysis will be unavailable)`);
  }

  // AI engine venv
  const venv = path.join(root, 'ai-engine', '.venv');
  record(
    'ai-engine venv',
    existsSync(venv) ? 'ok' : 'warn',
    existsSync(venv) ? 'present' : 'missing - run npm run setup:ai',
  );

  // Print
  const icon = { ok: 'OK  ', info: 'INFO', warn: 'WARN', fail: 'FAIL' };
  const width = Math.max(...results.map((r) => r.label.length));
  console.log('\nPromoAI Studio environment check\n');
  for (const r of results) {
    console.log(`${icon[r.level]}  ${r.label.padEnd(width)}  ${r.detail}`);
  }

  const failures = results.filter((r) => r.level === 'fail');
  console.log(`\n${failures.length === 0 ? 'No blocking problems.' : `${failures.length} blocking problem(s).`}\n`);
  process.exitCode = failures.length === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
