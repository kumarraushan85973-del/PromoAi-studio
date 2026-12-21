# PromoAI Studio — Dependency & Compatibility Report (Phase 0)

## 1. Missing Dependency Report

Legend: **BLOCKING** = must be resolved before the named phase can be considered complete.

| # | Dependency | Needed by phase | Status | Severity | Resolution |
|---|---|---|---|---|---|
| 1 | PostgreSQL 14+ server | 1 | Missing | **BLOCKING for Phase 1 DB tests** | Install PostgreSQL 16 natively, or Docker Desktop + `infrastructure/docker-compose.yml` |
| 2 | Redis 6+ | 1 (BullMQ) | Missing | Degraded (queue falls back to in-process) | Install Memurai/Redis, or Docker |
| 3 | Docker Desktop | 1 | Missing | Optional | Not required if Postgres/Redis installed natively |
| 4 | Python 3.11 or 3.12 | 2, 4, 5 | Only 3.15 present | **BLOCKING for AI engine deps** | Install Python 3.12; create `ai-engine/.venv` from it |
| 5 | `torch` (CPU build) | 2, 4, 5 | Not installed (no cp315 wheels) | Blocking for ML adapters | Requires #4 first |
| 6 | ComfyUI instance | 5 | Missing | **BLOCKING for real video generation** | Point `COMFYUI_BASE_URL` at a GPU host |
| 7 | CUDA GPU | 4, 5 | Absent (Intel iGPU, no CUDA) | **BLOCKING locally** | `REMOTE_GPU` mode is mandatory for real output |
| 8 | LivePortrait weights/runtime | 4 | Missing | BLOCKING for avatar video | Remote GPU service |
| 9 | MuseTalk weights/runtime | 4 | Missing | BLOCKING for lip-sync | Remote GPU service |
| 10 | TTS engine (Piper / Kokoro) | 4 | Missing | Blocking for narration | CPU-capable; weights need explicit approval |
| 11 | Ollama model ≥ 7B | 2, 3 | Only 1.5B / 3B installed | Quality limitation, not blocking | User pulls a larger model (approval required) |
| 12 | FFmpeg `libwhisper` | 5 (subtitles) | Compiled out (`--disable-whisper`) | Narrows subtitle source | Use user-supplied/AI-produced text, or a standalone ASR service |

## 2. Compatibility Report — version constraints that matter

| Component | Constraint | Why | Verified here |
|---|---|---|---|
| Node.js | ≥ 20.9 | Next.js 14/15 App Router minimum | v26.13.1 ✅ |
| Node.js | ≤ 24 recommended | Ecosystem lag on brand-new majors; Node 26 is newer than most deps' test matrix | ⚠️ v26 — must be verified per package |
| npm | ≥ 10 | workspace protocol | 11.20.0 ✅ |
| Python | 3.10 – 3.12 | torch / insightface / onnxruntime wheels | ❌ 3.15.2 |
| PostgreSQL | ≥ 14 | Prisma `Json`, `citext`, partial indexes | not installed |
| Redis | ≥ 6.2 | BullMQ `requirepass`, Lua scripts | not installed |
| FFmpeg | ≥ 5.1 (6/7 preferred) | `-filter_complex` concat, libass subtitles | N-129398 ✅ |

## 3. Risk Register

| Risk | Impact | Mitigation baked into the plan |
|---|---|---|
| Node 26 breaks a dependency's engine range | `npm install` warnings or a hard failure | Use `--engine-strict=false` default; pin Next.js to a version whose engines allow Node 26; fall back to Node 22 LTS if a package hard-fails |
| No Postgres/Redis installed | Phase 1 task says "verify database connection" | Ship `infrastructure/docker-compose.yml` **and** a native-install guide; health endpoints truthfully report `database: unavailable` and the test report records it |
| Only CPU available | Phases 4–5 cannot run locally | Adapters report `not_configured`; remote-GPU mode is first-class; **no fake outputs** |
| 1.5B/3B LLM produces weak JSON | Scripts may fail schema validation | Strict JSON schema + one repair retry + explicit failure surfaced to the user |
| 15 GB RAM shared with IDE/browser | OOM during Node builds | Avoid heavy local model loading; move heavy work to remote |

## 4. Recommended Execution Mode (restated)

```
Phases 1–3 : EXECUTION_MODE=LOCAL      (CPU: Node + Postgres + Redis + Ollama text)
Phases 4–5 : EXECUTION_MODE=REMOTE_GPU (ComfyUI / LivePortrait / MuseTalk on a CUDA host)
             Local GPU generation is disabled and reported as unavailable.
```
