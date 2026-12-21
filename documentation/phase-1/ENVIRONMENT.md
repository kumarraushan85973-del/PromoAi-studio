# Environment Configuration — Phase 1

Every external endpoint is an environment variable (Global Rule 12). Nothing is hard-coded
to a paid service, and no model is downloaded automatically.

## Files

| File | Used by | Committed? |
|---|---|---|
| `backend/.env` | Express API | no (`.env.example` is) |
| `database/.env` | Prisma CLI, seed script | no (`.env.example` is) |
| `frontend/.env.local` | Next.js | no (`.env.example` is) |
| `ai-engine/.env` | FastAPI service | no (`.env.example` is) |

Values already present in `process.env` win over file values, so container and CI
configuration is respected.

---

## Backend

### Runtime
| Variable | Default | Purpose |
|---|---|---|
| `NODE_ENV` | `development` | `production` refuses the dev JWT secret |
| `PORT` | `4000` | HTTP port |
| `HOST` | `127.0.0.1` | Bind address |

### Database
| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | *(dev fallback)* | PostgreSQL connection string. **Required in production.** |
| `DATABASE_POOL_MAX` | `10` | pg pool size |
| `PRISMA_LOG_QUERIES` | `false` | Log every SQL statement |

### Queue
| Variable | Default | Purpose |
|---|---|---|
| `REDIS_URL` | `redis://127.0.0.1:6379` | BullMQ backend |
| `QUEUE_ENABLED` | `false` | Set `true` once Redis exists; without it jobs report `not_configured` |

### Authentication
| Variable | Default | Purpose |
|---|---|---|
| `JWT_SECRET` | dev fallback | **≥32 chars. Required in production** (startup fails otherwise) |
| `JWT_ISSUER` | `promoai-studio` | `iss` claim |
| `JWT_AUDIENCE` | `promoai-studio-web` | `aud` claim |
| `JWT_EXPIRES_IN` | `7d` | `7d` / `12h` / `30m` / `45s` |

### HTTP / logging
| Variable | Default | Purpose |
|---|---|---|
| `CORS_ORIGINS` | `http://localhost:3000` | Comma-separated allow-list |
| `LOG_LEVEL` | `info` | pino level (`silent` in tests) |
| `RATE_LIMIT_WINDOW_MS` | `900000` | 15 minutes |
| `RATE_LIMIT_MAX` | `300` | Requests per window |
| `AUTH_RATE_LIMIT_MAX` | `20` | Auth-specific limit (brute-force protection) |

### AI
| Variable | Default | Purpose |
|---|---|---|
| `AI_EXECUTION_MODE` | `LOCAL` | `LOCAL` \| `REMOTE_GPU` |
| `LLM_PROVIDER` | `ollama` | `ollama` \| `openai-compatible` \| `none` |
| `LLM_BASE_URL` | `http://127.0.0.1:11434` | Ollama-compatible endpoint |
| `LLM_MODEL` | `qwen2.5:3b` | Model name; missing model ⇒ `degraded`, not a crash |
| `LLM_TIMEOUT_MS` | `120000` | Completion timeout |
| `COMFYUI_BASE_URL` | *(empty)* | Empty ⇒ `not_configured` |
| `REMOTE_GPU_BASE_URL` | *(empty)* | Empty ⇒ `not_configured` |
| `AI_ENGINE_BASE_URL` | *(empty)* | FastAPI service URL |

### Media & storage
| Variable | Default | Purpose |
|---|---|---|
| `FFMPEG_PATH` | `ffmpeg` | Binary name or absolute path |
| `FFPROBE_PATH` | `ffprobe` | Binary name or absolute path |
| `STORAGE_ROOT` | `./storage` | Uploads, renders, tmp |
| `MAX_UPLOAD_BYTES` | `52428800` | 50 MB |

---

## Frontend

| Variable | Default | Purpose |
|---|---|---|
| `NEXT_PUBLIC_API_BASE_URL` | `http://127.0.0.1:4000` | API origin. Only `NEXT_PUBLIC_*` reaches the browser |

---

## Database workspace

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Read by `database/prisma.config.ts` (Prisma 7 moved it out of the schema) |
| `SEED_ADMIN_EMAIL` | Demo account email (default `demo@promoai.studio`) |
| `SEED_ADMIN_PASSWORD` | Demo account password (default `PromoAI2025!`) |

---

## AI engine (FastAPI)

| Variable | Default | Purpose |
|---|---|---|
| `EXECUTION_MODE` | `LOCAL` | Mirrors `AI_EXECUTION_MODE` |
| `LLM_BASE_URL` | `http://127.0.0.1:11434` | Ollama endpoint |
| `LLM_MODEL` | `qwen2.5:3b` | Model to report on |
| `COMFYUI_BASE_URL` | *(empty)* | Empty ⇒ reported as `not_configured` |
| `FFMPEG_PATH` / `FFPROBE_PATH` | `ffmpeg` / `ffprobe` | Media tools |
| `CORS_ORIGINS` | `["http://localhost:3000"]` | JSON array |

---

## Secrets in this repository

`.env` files are git-ignored. The values shipped in `.env.example` are **development
placeholders only**:

- `JWT_SECRET=change-me-to-a-long-random-string-at-least-32-chars` — the server refuses to
  start in production with the built-in development fallback.
- `postgresql://promoai:promoai@…` — local-only credentials.

Before deploying: generate a real secret (`openssl rand -base64 48`), use a managed database
with TLS, and set `NODE_ENV=production`.
