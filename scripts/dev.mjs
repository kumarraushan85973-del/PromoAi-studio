#!/usr/bin/env node
/**
 * Development orchestrator: starts the backend, frontend and AI engine together.
 *
 * Each process keeps its own colour-coded, prefixed output. Ctrl+C stops all of them.
 * The AI engine is skipped automatically if its Python virtualenv is missing, with a
 * clear message rather than a crash.
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';

const COLORS = { backend: '\x1b[36m', frontend: '\x1b[35m', ai: '\x1b[33m', reset: '\x1b[0m' };

const aiPython = isWindows
  ? path.join(root, 'ai-engine', '.venv', 'Scripts', 'python.exe')
  : path.join(root, 'ai-engine', '.venv', 'bin', 'python');

const services = [
  {
    name: 'backend',
    command: 'npm',
    args: ['run', 'dev', '--workspace', '@promoai/backend'],
  },
  {
    name: 'frontend',
    command: 'npm',
    args: ['run', 'dev', '--workspace', '@promoai/frontend'],
  },
];

const skipAi = process.argv.includes('--no-ai') || process.env.PROMOAI_SKIP_AI === '1';

if (skipAi) {
  console.log(`${COLORS.ai}[ai]${COLORS.reset} skipped (--no-ai).`);
} else if (existsSync(aiPython)) {
  services.push({
    name: 'ai',
    command: aiPython,
    args: ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8000', '--reload'],
    cwd: path.join(root, 'ai-engine'),
  });
} else {
  console.log(
    `${COLORS.ai}[ai]${COLORS.reset} skipped: ai-engine/.venv not found. ` +
      'Run "npm run setup:ai" after installing Python 3.11+ to enable it.',
  );
}

const children = [];

for (const service of services) {
  const child = spawn(service.command, service.args, {
    cwd: service.cwd ?? root,
    shell: isWindows,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: process.env,
  });

  const prefix = `${COLORS[service.name] ?? ''}[${service.name}]${COLORS.reset}`;

  const pipe = (stream, target) => {
    stream.setEncoding('utf8');
    let buffer = '';
    stream.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) target.write(`${prefix} ${line}\n`);
    });
  };

  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);

  child.on('exit', (code) => {
    if (code !== 0 && code !== null) {
      console.error(`${prefix} exited with code ${code}`);
    }
  });

  children.push(child);
}

const shutdown = () => {
  for (const child of children) {
    if (!child.killed) child.kill();
  }
  setTimeout(() => process.exit(0), 500);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

console.log('\nPromoAI Studio development stack starting…');
console.log('  API      http://127.0.0.1:4000');
console.log('  Web      http://localhost:3000');
console.log('  AI       http://127.0.0.1:8000');
console.log('  Health   http://127.0.0.1:4000/health/full\n');
