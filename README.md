# PromoAI Studio

> **Transform Your Projects Into Professional Videos With AI.**

Self-hosted, open-model-first video generation studio. PromoAI Studio reads your project
documentation or repository, explains your product, writes a marketing script and storyboard,
casts an AI presenter and renders a finished MP4 — with every AI engine behind a replaceable
adapter and **no paid API required**.

**Current status: Phase 6 of 6 complete — every rendered video is measured and graded.**

Analysis, marketing scripts, storyboards, voice narration and video rendering all work, and each
render is validated from the finished file with `ffprobe`/`ffmpeg` (resolution, codec, frame rate,
duration, audio level, black frames, narration drift). Rendering is a CPU-only FFmpeg composition of
the approved storyboard — cross-faded scenes with the dialogue burned in as subtitles.
AI-generated footage needs a CUDA GPU and is reported as unavailable, never faked.

---

## Quick start (Windows, verified)

```powershell
# 1. Install dependencies
npm install

# 2. Get a database (creates a local PostgreSQL cluster on port 5433)
winget install --id PostgreSQL.PostgreSQL.16 --exact
powershell -ExecutionPolicy Bypass -File infrastructure/setup-local-postgres.ps1

# 3. Configure
#    start.bat creates these from the .example templates automatically, on port 5433
#    with a randomised JWT_SECRET. Only run these copies if you want the defaults as-is.
copy backend\.env.example backend\.env      # then set DATABASE_URL to port 5433
copy database\.env.example database\.env
copy frontend\.env.example frontend\.env.local

# 4. Create the schema and (optionally) seed a demo account
npm run db:generate
npm run db:migrate
npm run db:seed

# 5. Check everything is wired
npm run check:env

# 6. Run backend (:4000) + frontend (:3000) + AI engine (:8000)
npm run dev
```

Open <http://localhost:3000>.

Seeded demo account: `demo@promoai.studio` / `PromoAI2025!`

### Optional: the Python AI engine

```powershell
# Requires Python 3.11 or 3.12 (3.15 works for the web layer but not for ML libraries)
npm run setup:ai
```

## What works right now

| Area | Status |
|---|---|
| Landing page with live subsystem status | ✅ working |
| Registration, login, JWT sessions, logout | ✅ working |
| Dashboard with real statistics | ✅ working |
| Project create / list / search / detail / archive | ✅ working |
| Presenter library (definitions + consent records) | ✅ storage works, generation does not |
| Settings persistence | ✅ working |
| Health endpoints (`/health`, `/health/ready`, `/health/full`) | ✅ working |
| AI engine capability reporting | ✅ working |
| FFmpeg/FFprobe probing and media inspection | ✅ working |
| File upload (PDF, DOCX, MD, TXT, ZIP) with de-duplication | ✅ working (Phase 2) |
| Project analysis from description, document or GitHub repo | ✅ working, needs Ollama (Phase 2) |
| Marketing script with hook / body / call to action + versioning | ✅ working, needs Ollama (Phase 3) |
| Scene-level storyboard with approval gates | ✅ working, needs Ollama (Phase 3) |
| Voice narration (Piper, CPU) with measured duration | ✅ working (Phase 4) |
| Video rendering: storyboard + narration → MP4, cross-fades, burned-in subtitles | ✅ working, CPU only (Phase 5) |
| **Measured quality report** per render, with re-check and honest "not measured" states | ✅ working (Phase 6) |
| In-browser playback, scrubbing and download of rendered MP4s | ✅ working (Phase 6) |
| **Library preview thumbnails** — a real frame extracted from each finished file | ✅ working (post Phase 6) |
| **Presenter animation** | ⚠️ requires an NVIDIA CUDA GPU (Phase 4) |
| **AI-generated video footage** | ⚠️ requires a CUDA GPU + ComfyUI (Phase 5) |

## Architecture

```
PromoAI-Studio/
├── frontend/        Next.js 15 App Router, React 19, Tailwind, Framer Motion
├── backend/         Express 5 + TypeScript, JWT auth, Prisma, BullMQ
├── database/        Prisma 7 schema, migrations, seed
├── shared/          Domain types, Zod schemas, AI service interfaces
├── ai-engine/       FastAPI service — capability reporting (Phase 1)
├── video-engine/    FFmpeg/FFprobe wrapper
├── infrastructure/  docker-compose, local PostgreSQL bootstrap
├── storage/         uploads, renders, tmp (git-ignored)
├── scripts/         dev orchestrator, env check, smoke tests
└── documentation/   phase reports and guides
```

Full details: [`documentation/phase-1/ARCHITECTURE.md`](./documentation/phase-1/ARCHITECTURE.md)

## Documentation

| Document | Contents |
|---|---|
| [Installation guide](./documentation/phase-1/INSTALLATION.md) | Prerequisites, setup, troubleshooting |
| [Architecture](./documentation/phase-1/ARCHITECTURE.md) | Layers, request flow, adapter design |
| [API reference](./documentation/phase-1/API.md) | Every endpoint, request and response |
| [Database schema](./documentation/phase-1/DATABASE.md) | Models, relations, indexes |
| [Environment configuration](./documentation/phase-1/ENVIRONMENT.md) | Every variable and what it changes |
| [AI model configuration](./documentation/phase-1/AI_MODELS.md) | Adapters, execution modes |
| [Test report](./documentation/phase-1/TEST_REPORT.md) | What was run and what it produced |
| [Phase 1 report](./documentation/phase-1/PHASE_1_REPORT.md) | Scope, deliverables, limitations |
| [Phase 1 final completion report](./documentation/phase-1/FINAL_COMPLETION_REPORT.md) | Final task ledger and sign-off |
| [Phase 2 report](./documentation/phase-2/PHASE_2_REPORT.md) | Project intelligence: ingestion, analysis, verified runs |
| [Phase 3 report](./documentation/phase-3/PHASE_3_REPORT.md) | Scripts and storyboards: generation, versioning, approval gates |
| [Phase 4 report](./documentation/phase-4/PHASE_4_REPORT.md) | Voice narration (Piper) and the CUDA-gated presenter |
| [Phase 5 report](./documentation/phase-5/PHASE_5_REPORT.md) | Video rendering: FFmpeg composition, verified MP4 output |
| [Phase 6 report](./documentation/phase-6/PHASE_6_REPORT.md) | Quality validation: measured checks, re-check, playback fix |
| [Phase 0 reports](./documentation/phase-0/README.md) | Hardware and dependency audit |

## Design principles

1. **Never fake output.** An unimplemented engine returns `not_configured` with a reason and
   a remedy. No placeholder renders, no simulated progress bars.
2. **Everything is an adapter.** Each AI capability is an interface in `shared/src/types/ai.ts`;
   swapping Ollama for vLLM or LivePortrait for another model changes one file.
3. **Health is honest.** `/health/full` probes every dependency and reports the truth, including
   what is missing and how to fix it.
4. **No paid APIs are mandatory.** Local Ollama, local FFmpeg, optional self-hosted ComfyUI.
5. **Models are never downloaded automatically.** Doing so requires explicit approval.

## Licence and model weights

Application code is yours to license. Third-party model weights (Wan, HunyuanVideo, LTX-Video,
LivePortrait, MuseTalk, Kokoro, Piper) carry their own licences — check each before commercial
use. Remotion, if adopted in Phase 5, has its own commercial licensing terms.
