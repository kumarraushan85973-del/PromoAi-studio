# Test Report — Phase 1

All results below were produced by running the software on the reference machine
(Windows 11, Node 26.13.1, PostgreSQL 16.16, FFmpeg N-129398, Ollama with qwen2.5:1.5b/3b).
Nothing here is projected or assumed.

**Date:** 2026-12-18 · **Verdict: PASS** — with one knowingly unmet dependency (Redis).

---

## 1. Summary

| Suite | Command | Result |
|---|---|---|
| Type checking (4 workspaces) | `npm run typecheck` | ✅ pass, 0 errors |
| Backend unit + integration | `npm test` | ✅ **21/21 pass** |
| Live API end-to-end | `npm run test:smoke` | ✅ **34/34 checks pass** |
| Browser UI (Playwright, Chromium) | `npm run test:browser` | ✅ **16/16 pass, 0 console errors** |
| Production build | `npm run build` | ✅ 12 routes compiled |
| Media toolchain | `npm run doctor` | ✅ encoders + filters present |
| Database migration | `npm run db:migrate` | ✅ 9 tables + migration history |
| Seed | `npm run db:seed` | ✅ idempotent, ran twice |

---

## 1a. Final relay results (after the last code change)

Code changed after the first report (Redis retry cap), so the affected suites were re-run.
Suites whose code paths did **not** change were not repeated.

| Suite | Command | Passed | Failed | Skipped |
|---|---|---|---|---|
| Backend unit + integration | `npm test` | **21** | **0** | **0** |
| Live API end-to-end | `npm run test:smoke` | **34** | **0** | **0** |
| Browser UI (Playwright) | `npm run test:browser` | **16** | **0** | **0** |
| Clean-room typecheck | `npm run typecheck` (extracted zip) | **4/4 workspaces** | 0 | 0 |
| Clean-room build | `npm run build` (extracted zip) | **1** | 0 | 0 |
| Clean-room tests | `npm test` (extracted zip) | **21** | **0** | **0** |

**Totals: 71 assertions passed, 0 failed, 0 skipped.**

## 1b. Service status at completion

| Service | Port | Status | Evidence |
|---|---|---|---|
| PostgreSQL 16.16 (project cluster) | 5433 | ✅ running | listener present; `SELECT 1` → ok |
| Prisma migrations | — | ✅ applied | 1 migration recorded, `finished_at` set, not rolled back |
| Database tables | — | ✅ 10 tables | 9 models + `_prisma_migrations` |
| Backend API | 4000 | ✅ running | `GET /health` → 200, `database: ok` |
| Frontend (Next.js) | 3000 | ✅ running | `GET /` → 200, "Ready in 2.7s" |
| AI engine (FastAPI) | 8000 | ✅ running | `GET /health` → 200 |
| Redis | 6379 | ⚠️ not installed | reported `unavailable` on `/health/full`; retry capped |

## 1c. Remaining errors

**None blocking.** The only recurring log line is the intentional, now single-shot warning:

```
{"level":40,"module":"queue","err":"connect ECONNREFUSED 127.0.0.1:6379",
 "msg":"redis unavailable; background jobs disabled (set QUEUE_ENABLED=true once Redis is running)"}
```

This is a truthful report of a missing optional dependency, not a fault. It is emitted once
per start (previously every 5 seconds).

## 2. Type checking

```
> @promoai/shared@0.1.0    typecheck  -> pass
> @promoai/database@0.1.0  typecheck  -> pass
> @promoai/backend@0.1.0   typecheck  -> pass
> @promoai/frontend@0.1.0  typecheck  -> pass
```

Strict mode with `noUncheckedIndexedAccess` in shared, database, backend and frontend.

## 3. Backend test suite — 21/21

```
✓ test/api.test.ts  (11 tests)
✓ test/unit.test.ts (10 tests)
  Test Files  2 passed (2)
       Tests  21 passed (21)
```

Coverage:

| Area | Assertion |
|---|---|
| Service root | advertises the service |
| Liveness | `/health` 200 + `X-Request-Id` header present |
| Readiness | `/health/ready` mirrors real DB state (200 when reachable) |
| Full health | all components present; every state in the allowed set; every detail non-empty |
| Capability matrix | all 8 engines report `available: false`; detail mentions Phase 1 |
| Validation | weak password → 400 with field details |
| Malformed body | invalid JSON → 400 `INVALID_REQUEST_BODY` |
| 404 | unknown route → standard envelope |
| Auth guard | no token → 401; malformed token → 401 |
| No fake jobs | `POST /videos/jobs` → 503 with a reason |
| Config | `durationToMs` parses `7d/12h/30m/45s`; rejects nonsense |
| Config | defaults applied; dev secret warns; production refuses dev secret; invalid URL rejected |
| GitHub URL | accepts owner/repo, strips `.git`, rejects non-GitHub, malformed paths, `file://`, traversal |
| Adapters | placeholder reports `configured: false` |

The suite runs against the **live database** (configuration loaded from `backend/.env`, no
hard-coded fallback). Tests also pass with the database absent, asserting the honest 503 branch.

## 4. Live API end-to-end — 34/34

`npm run test:smoke` against the running stack:

```
=== Health ===                       PASS  GET /health/ready -> 200
                                     PASS  database component is ok
=== Register ===                     PASS  POST /auth/register -> 201
                                     PASS  access token returned
                                     PASS  user echoed back
=== Reject weak password ===         PASS  -> 400, field-level details present
=== Duplicate registration ===       PASS  -> 409
=== Login ===                        PASS  -> 200
=== Wrong password ===               PASS  -> 401
=== Unauthenticated access ===       PASS  -> 401
=== Create project ===               PASS  -> 201, id returned
=== List projects ===                PASS  -> 200, total = 1
=== Search filter ===                PASS  matched the project
=== Project detail ===               PASS  -> 200, name matches
                                     PASS  no analysis exists yet (nothing fabricated)
=== Update project ===               PASS  -> 200, rename persisted
=== Dashboard stats ===              PASS  -> 200, projects.total = 1
                                     PASS  videos.total = 0 (no renders exist)
=== Capability matrix ===            PASS  videoGeneration unavailable
                                     PASS  avatarGeneration unavailable
=== Video job refuses honestly ===   PASS  -> 503 (expected)
                                     PASS  explains generation is unavailable
                                     PASS  no job object was fabricated
=== Settings round-trip ===          PASS  GET/PUT -> 200, persisted
=== Archive project ===              PASS  DELETE -> 204, then 404

ALL SMOKE CHECKS PASSED
```

## 5. Browser UI — 16/16, zero console errors

`npm run test:browser` (Playwright + Chromium, real DOM):

```
=== Landing page ===       PASS  title, hero heading
                           PASS  live system status panel rendered (client fetch)
                           PASS  PostgreSQL reported Operational
=== Registration ===       PASS  redirected to /dashboard
                           PASS  engine availability rendered
                           PASS  greeting shows the user's name
=== Create project ===     PASS  redirected to the new project page
                           PASS  project name shown
                           PASS  no analysis is claimed (Phase 2 notice)
=== Project library ===    PASS  project appears
=== Video library ===      PASS  honestly reports no renders
=== Settings ===           PASS  environment probes shown
                           PASS  preferences saved
=== Logout / login ===     PASS  sign-out -> /login
                           PASS  signed back in

Console errors: 0
ALL BROWSER CHECKS PASSED
```

### Bugs this suite found and that were fixed

| Bug | Symptom | Fix |
|---|---|---|
| `<div>` inside `<p>` | React hydration error on the dashboard stat tiles | Skeleton container changed to `<div>` |
| `setState` during render | "Cannot update a component while rendering a different component (Router)" | Redirect moved into `useEffect` |
| `Skeleton` prop mismatch | Type error on optional children | `CapabilityGate` children made optional |
| Unreachable filter detection | `npm run doctor` falsely reported missing `subtitles`/`scale`/`amix`/`concat` | Token-based parsing of `ffmpeg -filters` output |
| `.env` not loaded | Backend silently used fallback config | `dotenv.config()` in `config/env.ts` |
| Test suite hid a DB failure | Tests used a hard-coded URL and passed while the DB was down (28P01) | Tests now load the real config via `loadEnv()` |
| Redis retry flood | Connection failures logged every 5 s forever, burying real errors | Retry capped at 5 attempts; single warning; recovery on next probe |
| Zip excluded `.env.example` | Fresh extract could not configure itself (pattern `.env.*` over-matched) | Prune only exact `.env` / `.env.local` after copy |

## 5a. Verification added after the first report

**Rate limiting confirmed live (not just wired).** A repeated smoke-test run hit the auth
limiter at its threshold and every auth request subsequently returned **HTTP 429** with the
standard envelope — proving the middleware genuinely blocks abuse. The development
`AUTH_RATE_LIMIT_MAX` was then raised to 200 so repeated local test runs are not blocked;
the production default in `.env.example` remains 20.

**Clean-room package verification.** The distributable zip was extracted to an empty
directory and verified end to end without touching the original workspace:

```
extract -> copy *.env.example -> npm install (439 packages)
        -> npm run db:generate  ✔ Generated Prisma Client (7.10.1)
        -> npm run typecheck    ✔ all 4 workspaces
        -> npm run build        ✔ Compiled successfully in 11.3s
        -> npm test             ✔ 21/21 pass
```

This proves the archive is self-sufficient: no build artefacts, no `node_modules`, no
secrets, no generated Prisma client, and no database cluster are required in the zip.

## 6. Database verification

```
$ psql -h 127.0.0.1 -p 5433 -U promoai -d promoai -c "\dt"
 _prisma_migrations | ai_avatars | generated_videos | marketing_scripts | project_analyses
 projects | storyboards | uploaded_files | users | video_jobs
(10 rows)

$ psql ... -c "SELECT (SELECT count(*) FROM users) users, (SELECT count(*) FROM projects) projects,
                      (SELECT count(*) FROM project_analyses) analyses,
                      (SELECT count(*) FROM generated_videos) videos;"
 users | projects | analyses | videos
-------+----------+----------+--------
     8 |        7 |        0 |      0
```

**This row is the core honesty check:** users and projects exist because the tests created
them; analyses and videos are zero because no generator exists. Nothing was seeded or
back-filled to make the UI look complete.

Migration: `20261218114920_init` applied cleanly. Seed script is idempotent (verified by
running it twice — second run reported "user already has N project(s); skipped").

## 7. Health probe output (live)

```json
{
  "status": "degraded",
  "executionMode": "LOCAL",
  "components": [
    { "name": "database",   "state": "ok",             "detail": "PostgreSQL reachable", "latencyMs": 169 },
    { "name": "redis",      "state": "unavailable",    "detail": "Redis unavailable at redis://127.0.0.1:6379 ..." },
    { "name": "llm",        "state": "ok",             "detail": "Connected. Model qwen2.5:3b installed." },
    { "name": "ffmpeg",     "state": "ok",             "detail": "ffmpeg version N-129398-..." },
    { "name": "ffprobe",    "state": "ok",             "detail": "ffprobe version N-129398-..." },
    { "name": "comfyui",    "state": "not_configured", "detail": "Endpoint not configured..." },
    { "name": "remote-gpu", "state": "not_configured", "detail": "Endpoint not configured..." },
    { "name": "ai-engine",  "state": "ok",             "detail": "Reachable (HTTP 200)" },
    { "name": "storage",    "state": "ok",             "detail": "Writable: ../storage" }
  ]
}
```

Overall `degraded` is correct and intentional: Redis is genuinely not installed.

## 8. AI engine (FastAPI, port 8000)

```
GET /health       -> 200  llm: ok (qwen2.5:3b installed)
                          comfyui: not_configured
                          ffmpeg: ok
                          gpu: not_configured ("No NVIDIA CUDA device detected")
GET /capabilities -> 200  llmAnalysis available: true
                          textToImage / avatarAnimation / voiceSynthesis / videoGeneration: false
POST /generate    -> 501  {"error":"not_implemented","phase":"1 of 6","remedy":...}
```

The 501 is the assertion that matters: the service refuses rather than returning a
plausible-looking fake.

## 9. Media toolchain

```
OK    ffmpeg N-129398-gbfce5ca571-20261129
OK    ffmpeg encoders  - present: libx264, aac
OK    ffmpeg filters   - present: subtitles, scale, amix, concat
OK    ffprobe N-129398-gbfce5ca571-20261129
Media toolchain is fully available.
```

`inspectMedia()` verified against a real generated MP4 (320×240, 25 fps, h264 + aac, 2.0 s),
returning correct duration, bitrate and per-stream details from actual ffprobe JSON.

## 10. Production build

```
✓ Compiled successfully in 27.2s
Route (app)                              Size  First Load JS
┌ ○ /                                 6.22 kB          171 kB
├ ○ /dashboard                        3.68 kB          174 kB
├ ○ /dashboard/avatars                1.99 kB          172 kB
├ ○ /dashboard/projects               3.02 kB          173 kB
├ ƒ /dashboard/projects/[id]          3.44 kB          173 kB
├ ○ /dashboard/projects/new           3.81 kB          200 kB
├ ○ /dashboard/settings               4.22 kB          201 kB
├ ○ /dashboard/videos                 1.91 kB          172 kB
├ ○ /login                            8.33 kB          200 kB
└ ○ /register                         5.83 kB          197 kB
```

All 9 application routes return HTTP 200 against the dev server.

---

## 11. Known limitations and untested paths

Recorded honestly rather than omitted.

| Item | Status | Impact |
|---|---|---|
| **Redis not installed** | Untested | Queue code exists but no job has ever been enqueued/processed. `backgroundJobs` reports unavailable. Phase 2 needs it. |
| **JWT expiry** | Not exercised | Expiry path exists (`JWTExpired` → 401) but no test advances the clock. |
| **CORS rejection** | Not exercised | Allow-list logic present; no test uses a disallowed origin. |
| **File upload** | Not implemented | Phase 2. `MAX_UPLOAD_BYTES` is read but unused. |
| **Token storage** | localStorage | Acceptable for Phase 1. Phase 6 kept it, because the video-stream route accepts `?token=` for `<video>` elements (redacted from logs). Moving to httpOnly cookies + CSRF is still outstanding. |
| **No refresh tokens** | By design | 7-day access token, re-login on expiry. |
| **Soft-deleted rows accumulate** | By design | No purge job; intentional to preserve audit history. |
| **BigInt serialisation** | Untested | `GeneratedVideo.sizeBytes` is BigInt; no video rows exist yet to prove the JSON path. |
| **Remote GPU / ComfyUI** | Untested | Endpoints unconfigured; probes report `not_configured`. Cannot be verified without a GPU host. |
| **Windows-only verification** | Scope | Only verified on Windows 11. Paths use `node:path`; Linux/macOS expected to work but unverified. |
| **Python 3.15** | Workaround needed | ML libraries have no cp315 wheels; `ai-engine` installs from binary wheels only. Python 3.12 is the supported path. |
| **No E2E video test** | Out of scope | No video pipeline exists until Phase 5. |

## 12. Reproducing this report

```powershell
npm run typecheck
npm test
npm run dev                 # separate terminal, then:
npm run test:smoke
npm run test:browser
npm run doctor
npm run build
```
