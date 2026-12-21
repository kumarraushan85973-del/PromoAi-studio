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

## Quick start (Windows, one command)

```powershell
git clone https://github.com/kumarraushan85973-del/PromoAi-studio.git
cd PromoAi-studio
start.bat
```

Double-clicking `start.bat` does the same thing. On a laptop that has nothing installed
yet it downloads and configures everything **before** starting:

| What | How | Note |
|---|---|---|
| Node.js LTS | `winget install OpenJS.NodeJS.LTS` | only if missing or older than 20.19 |
| PostgreSQL 16 | `winget install PostgreSQL.PostgreSQL.16` | Windows shows a UAC prompt |
| Python 3.12 | `winget install Python.Python.3.12` | runs the AI engine on :8000 |
| FFmpeg | `winget install Gyan.FFmpeg` | rendering and quality checks |
| npm packages + Prisma client | `npm ci`, `prisma generate` | |
| local PostgreSQL cluster | `infrastructure/pgdata`, port 5433 | disposable, git-ignored |
| schema + demo account | `prisma migrate deploy`, `db:seed` | `demo@promoai.studio` / `PromoAI2025!` |
| AI engine virtualenv, Piper narration | `pip install -r requirements.txt`, `piper-tts`, one voice | narration works out of the box |
| Ollama + `qwen2.5:3b` | `winget install Ollama.Ollama`, `ollama pull` | asked once, about 2.5 GB |

Then it starts all three services and opens <http://localhost:3000>.

The second run does none of that again: `.promoai-setup.json` records what is already
installed, so a normal start goes straight to the services in a couple of seconds.

### Options

| Flag | Effect |
|---|---|
| `--setup` | redo the setup, including downloads and migrations |
| `--setup-only` | install and configure, do not start the servers |
| `--no-ai` | skip the Python AI engine (`:8000`) |
| `--no-voice` | skip Piper narration (no voice track) |
| `--no-llm` | skip Ollama and the language model (no text generation) |
| `--no-browser` | do not open the browser when the app is up |
| `--no-install` | never install system tools, only report what is missing |
| `--force` | reinstall the npm and pip packages |
| `--yes` | accept every optional download |
| `--help` | list the flags |

### Requirements

- Windows 10 1809+ or Windows 11, with `winget` (App Installer) available
- About 6 GB free disk; the optional language model is 2.5 GB of that
- 8 GB RAM recommended
- Internet access for the first run

### Starting by hand (any OS)

`start.bat` only automates these steps; you can run them yourself if you prefer:

```powershell
npm ci                          # dependencies
npm run db:generate             # Prisma client
copy backend\.env.example backend\.env          # then set DATABASE_URL to port 5433
copy database\.env.example database\.env
copy frontend\.env.example frontend\.env.local
powershell -ExecutionPolicy Bypass -File infrastructure/setup-local-postgres.ps1
npm run db:deploy --workspace @promoai/database # migrations
npm run db:seed                                 # demo account
npm run setup:ai                                # Python virtualenv for the AI engine
npm run check:env                               # what is wired, what is missing
npm run dev                                     # backend :4000, frontend :3000, AI :8000
```

On macOS or Linux, install Node.js 20.19+, PostgreSQL 16 and FFmpeg with your package
manager, then run everything from `npm run db:generate` onward. Only the Windows cluster
bootstrap is PowerShell; Docker works everywhere:
`docker compose -f infrastructure/docker-compose.yml up -d postgres`.

Seeded demo account: `demo@promoai.studio` / `PromoAI2025!`

### Optional pieces, and how they fail

Nothing here is mandatory, and nothing pretends to work when it does not:

- **Ollama + a language model** (`LLM_MODEL=qwen2.5:3b` in `backend/.env`): needed for
  project analysis, marketing scripts and storyboards. Without it those endpoints return
  `not_configured` with the command that fixes it. `start.bat` offers to install it.
- **Piper narration**: installed into `ai-engine/.venv`, voice downloaded to
  `storage/models/piper`, and `TTS_PYTHON_PATH` pointed at that interpreter. If the voice
  is missing the render simply has no audio track, and the quality report says so.
- **CUDA-only engines** (presenter animation, AI-generated footage): reported as
  unavailable on a laptop without an NVIDIA GPU. Never faked.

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
| [Publishing on GitHub](./documentation/GITHUB-PUBLISH.md) | What is never committed, clean clone test, CI |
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
