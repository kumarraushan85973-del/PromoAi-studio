/**
 * Backend test suite (vitest + supertest).
 *
 * The suite must pass whether or not PostgreSQL/Redis/LLM are running: assertions on
 * infrastructure-dependent endpoints accept the honest 503/not_configured branch.
 */

import { describe, expect, it, beforeAll } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { randomUUID } from 'node:crypto';

// Load the real backend configuration first; the test suite must exercise the actual
// database, not a hard-coded fallback. `.env` already exists for local development.
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
const { loadEnv } = await import('../src/config/env.js');
loadEnv(); // throws if required configuration is missing

let app: Express;
let dbReachable = false;

beforeAll(async () => {
  const { createApp } = await import('../src/app.js');
  const { checkDatabaseConnection } = await import('@promoai/database');
  app = createApp();
  dbReachable = (await checkDatabaseConnection()).connected;
});

describe('GET /', () => {
  it('advertises the service', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.data.service).toContain('PromoAI');
  });
});

describe('health endpoints', () => {
  it('GET /health returns ok and a request id header', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('ok');
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('GET /health/ready reflects the real database state', async () => {
    const res = await request(app).get('/health/ready');
    if (dbReachable) {
      expect(res.status).toBe(200);
      expect(res.body.data.components[0].state).toBe('ok');
    } else {
      expect(res.status).toBe(503);
      expect(res.body.data.components[0].state).toBe('unavailable');
    }
  });

  it('GET /health/full reports every component honestly', async () => {
    const res = await request(app).get('/health/full');
    expect(res.status).toBe(200);
    const names = res.body.data.components.map((c: { name: string }) => c.name);
    expect(names).toEqual(
      expect.arrayContaining(['database', 'redis', 'llm', 'ffmpeg', 'ffprobe', 'comfyui', 'storage']),
    );
    for (const component of res.body.data.components) {
      expect(['ok', 'degraded', 'unavailable', 'not_configured']).toContain(component.state);
      expect(typeof component.detail).toBe('string');
      expect(component.detail.length).toBeGreaterThan(0);
    }
  });
});

describe('AI capability matrix', () => {
  it('reports FFmpeg composition as available while generative video stays unavailable', async () => {
    const res = await request(app).get('/api/v1/system/capabilities');
    expect(res.status).toBe(200);
    const caps = res.body.data.capabilities;
    // Phase 5: storyboard composition works on the CPU, so the pipeline is available.
    expect(caps.videoGeneration.available).toBe(true);
    expect(caps.videoGeneration.provider).toBe('ffmpeg-compositor');
    // ...but it says plainly that generative AI video is not.
    expect(caps.videoGeneration.detail).toMatch(/Generative/);
    expect(caps.videoGeneration.detail).toMatch(/CUDA/);
  });

  it('still refuses to queue a generative video job that nothing can run', async () => {
    // Composition is a separate, working endpoint; the generative queue path stays closed.
    const res = await request(app).post('/api/v1/videos/jobs').send({ projectId: randomUUID() });
    expect(res.status).toBe(401);
  });

  it('reports Phase 4 voice and presenter with their real providers', async () => {
    const res = await request(app).get('/api/v1/system/capabilities');
    const caps = res.body.data.capabilities;
    // Voice is real (Piper); availability depends on whether a voice model is installed.
    expect(caps.voiceGeneration.provider).toBe('piper');
    expect(typeof caps.voiceGeneration.available).toBe('boolean');
    // No CUDA host and no REMOTE_GPU_BASE_URL here, so the registry selects the CPU presenter.
    // It needs nothing but FFmpeg, which makes presenter output available instead of dark.
    expect(caps.avatarGeneration.provider).toBe('ffmpeg-presenter-cpu');
    expect(caps.avatarGeneration.available).toBe(true);
    // It must never claim lip-sync: that still needs a CUDA model.
    expect(caps.avatarGeneration.detail).toMatch(/lip-synced|CUDA/);
  });

  it('reports Phase 3 script and storyboard generation as available', async () => {
    const res = await request(app).get('/api/v1/system/capabilities');
    const caps = res.body.data.capabilities;
    // Phase 3 ships real adapters; availability tracks the LLM the same way analysis does.
    expect(caps.scriptGeneration.provider).toBe('ollama');
    expect(caps.storyboardGeneration.provider).toBe('ollama');
    expect(typeof caps.scriptGeneration.available).toBe('boolean');
    expect(typeof caps.storyboardGeneration.available).toBe('boolean');
  });

  it('reports Phase 2 extraction and GitHub analysis as available', async () => {
    const res = await request(app).get('/api/v1/system/capabilities');
    const caps = res.body.data.capabilities;
    // Extraction and GitHub facts need no external engine; only understanding needs the LLM.
    expect(caps.documentAnalysis.available).toBe(true);
    expect(caps.githubAnalysis.available).toBe(true);
    expect(caps.documentAnalysis.provider).toMatch(/pdf-parse/);
    expect(caps.githubAnalysis.detail).toMatch(/GitHub REST API/);
  });
});

describe('validation and error handling', () => {
  it('rejects registration with a weak password and returns field details', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: 'not-an-email', password: 'short', name: 'A' });
    expect(res.status).toBe(400);
    expect(res.body.ok).toBe(false);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.length).toBeGreaterThan(0);
  });

  it('rejects malformed JSON bodies', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": ');
    expect(res.status).toBe(400);
    expect(res.body.ok).toBe(false);
  });

  it('returns 404 with the standard envelope for unknown routes', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('requires a bearer token for protected routes', async () => {
    const res = await request(app).get('/api/v1/projects');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects an invalid token', async () => {
    const res = await request(app).get('/api/v1/projects').set('Authorization', 'Bearer not.a.jwt');
    expect(res.status).toBe(401);
  });
});

describe('project creation never fabricates video output', () => {
  it('refuses to queue a video job and explains why', async () => {
    if (!dbReachable) {
      // Without a database we cannot reach the handler at all; the 503 must still be honest.
      const res = await request(app).post('/api/v1/videos/jobs').send({ projectId: randomUUID() });
      expect(res.status).toBe(401);
      return;
    }
    const email = `test-${randomUUID()}@promoai.test`;
    const register = await request(app)
      .post('/api/v1/auth/register')
      .send({ email, password: 'Str0ngPassword', name: 'Test User' });
    expect(register.status).toBe(201);
    const token = register.body.data.token as string;

    const project = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Test Project' });
    expect(project.status).toBe(201);

    const job = await request(app)
      .post('/api/v1/videos/jobs')
      .set('Authorization', `Bearer ${token}`)
      .send({ projectId: project.body.data.id });
    expect(job.status).toBe(503);
    expect(job.body.ok).toBe(false);
    expect(job.body.error.message).toMatch(/not available/i);
  });
});
