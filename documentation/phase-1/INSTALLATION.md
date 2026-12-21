# Installation Guide — Phase 1

Verified on Windows 11 (build 10.0.26300) with Node.js 26.13.1, npm 11.20.0 and
PostgreSQL 16.16. Records the actual commands that worked, including the problems hit.

## 1. Prerequisites

| Requirement | Minimum | Notes |
|---|---|---|
| Node.js | 20.19 | Verified on 26.13.1 |
| npm | 10 | Verified on 11.20.0 (workspaces required) |
| PostgreSQL | 14 | Verified on 16.16 |
| FFmpeg + FFprobe | 5.1 | Needs `libx264`, `aac`, `libass` (`subtitles` filter) |
| Python | 3.11 or 3.12 | Only for `ai-engine`. 3.15 works for the web layer but has no `pydantic-core` wheels for some versions |
| Redis | 6+ | Optional — app degrades honestly without it |

Check what you have:

```powershell
node --version; npm --version; python --version; ffmpeg -version
```

## 2. Install dependencies

```powershell
cd PromoAI-Studio
npm install
```

If npm reports "install scripts not yet covered by allowScripts" (Prisma and esbuild need them):

```powershell
npm install-scripts approve prisma @prisma/engines esbuild msgpackr-extract
npm run db:generate
```

## 3. Database

### Option A — project-local cluster (what this environment uses)

The machine-wide PostgreSQL service requires Administrator rights to start and stop. This
script creates a disposable cluster owned by the current user on port **5433**:

```powershell
winget install --id PostgreSQL.PostgreSQL.16 --exact
powershell -ExecutionPolicy Bypass -File infrastructure/setup-local-postgres.ps1
```

Output ends with the URL to use:

```
DATABASE_URL=postgresql://promoai:promoai@127.0.0.1:5433/promoai?schema=public
```

### Option B — Docker

```powershell
docker compose -f infrastructure/docker-compose.yml up -d postgres
```
Then use port `5432`.

### Apply the schema

```powershell
copy database\.env.example database\.env     # set DATABASE_URL
npm run db:migrate                            # creates tables from prisma/migrations
npm run db:seed                               # optional demo account
```

`npm run db:migrate` needs the role to be allowed to create a shadow database. The setup
script creates `promoai` normally; if migration fails with `P3014`, run:

```sql
ALTER ROLE promoai CREATEDB;
```

## 4. Configuration

```powershell
copy backend\.env.example backend\.env
copy frontend\.env.example frontend\.env.local
copy ai-engine\.env.example ai-engine\.env      # optional
```

Set in `backend/.env`:

- `DATABASE_URL` — the URL from step 3
- `JWT_SECRET` — at least 32 characters (production refuses to start with the dev default)
- `CORS_ORIGINS` — must include the frontend origin

Verify:

```powershell
npm run check:env
```

```
INFO  Node.js              v26.13.1
INFO  npm                  11.20.0
OK    FFmpeg               ffmpeg version N-129398-...
OK    backend/.env         present
OK    frontend/.env.local  present
INFO  DATABASE_URL         postgresql://promoai:***@127.0.0.1:5433/promoai?schema=public
OK    Ollama               2 model(s); qwen2.5:3b installed
OK    ai-engine venv       present

No blocking problems.
```

## 5. Run

```powershell
npm run dev
```

| Service | URL |
|---|---|
| Web app | <http://localhost:3000> |
| REST API | <http://127.0.0.1:4000> |
| Health | <http://127.0.0.1:4000/health/full> |
| AI engine | <http://127.0.0.1:8000/health> |

The `dev` script starts the AI engine only if `ai-engine/.venv` exists (run `npm run setup:ai`
first); otherwise it prints a notice and starts the other two.

## 6. Python AI engine (optional)

```powershell
npm run setup:ai
```

If `pip install` fails building `pydantic-core` with `link.exe not found`, you are on
Python 3.15 without MSVC build tools. Either install Python 3.12, or install from wheels only:

```powershell
ai-engine\.venv\Scripts\python -m pip install --only-binary=:all: fastapi "uvicorn[standard]" pydantic-settings httpx psutil python-multipart
```

## 7. Verify your install

```powershell
npm run typecheck          # all workspaces
npm test                   # 21 backend tests
npm run test:smoke         # live API end-to-end (API must be running)
npm run test:browser       # Playwright UI flow (web + API must be running)
npm run doctor             # FFmpeg encoder/filter check
```

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `P1001: Can't reach database server` | PostgreSQL not running | Start the cluster: see `infrastructure/README.md` |
| `P3014: could not create the shadow database` | Role lacks CREATEDB | `ALTER ROLE promoai CREATEDB;` |
| `password authentication failed` | Wrong credentials / wrong port | Check `DATABASE_URL`; local cluster uses **5433** |
| `Cannot find package '@promoai/database'` | Workspace not built | `npm run build:shared && npm run build --workspace @promoai/database` |
| `Module not found: './types/common.js'` (webpack) | Missing `extensionAlias` | Already configured in `frontend/next.config.ts` |
| Login returns 503 | Database unreachable | Check `/health/ready` |
| Jobs never start | Redis not running | Expected — `/health/full` reports `redis: not_configured`; set `QUEUE_ENABLED=true` once Redis exists |
| Port already in use | Another instance running | Change `PORT` / stop the other process |
