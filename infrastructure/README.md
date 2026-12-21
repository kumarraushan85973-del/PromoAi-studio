# PromoAI Studio local infrastructure

## PostgreSQL

Two supported ways to get a database:

### Option A — project-local cluster (used in this environment)

The machine-wide PostgreSQL service needs Administrator rights to start/stop, which the
development shell does not have. This script creates a disposable cluster owned by the
current user on port **5433**:

```powershell
# Install PostgreSQL 16 first (once)
winget install --id PostgreSQL.PostgreSQL.16 --exact

# Initialise + start + create role/database (idempotent)
powershell -ExecutionPolicy Bypass -File infrastructure/setup-local-postgres.ps1
```

Result: `postgresql://promoai:promoai@127.0.0.1:5433/promoai?schema=public`

Start/stop manually:

```powershell
& "C:\Program Files\PostgreSQL\16\bin\pg_ctl.exe" -D "infrastructure\pgdata" -o "-p 5433 -c listen_addresses=127.0.0.1" -l "infrastructure\pgdata\server.log" start
& "C:\Program Files\PostgreSQL\16\bin\pg_ctl.exe" -D "infrastructure\pgdata" stop
```

`infrastructure/pgdata/` is git-ignored and contains only disposable local data.

### Option B — Docker Compose

```bash
docker compose -f infrastructure/docker-compose.yml up -d
```

Then set `DATABASE_URL=postgresql://promoai:promoai@127.0.0.1:5432/promoai?schema=public`.

## Redis

Redis is optional. Without it the app runs in **degraded mode**: background jobs are
reported as `not_configured` on `/health/full` and job submission returns an explicit error
rather than queueing work nothing can process.

```bash
docker compose -f infrastructure/docker-compose.yml up -d redis
```

Or on Windows without Docker:

```powershell
winget install --id Memurai.MemuraiDeveloper --exact
```

Then set `QUEUE_ENABLED=true` in `backend/.env`.

## Verifying

```powershell
curl http://127.0.0.1:4000/health/full
```

Every component reports its real state — `ok`, `degraded`, `unavailable` or
`not_configured`. Nothing is reported as healthy unless it actually answered.
