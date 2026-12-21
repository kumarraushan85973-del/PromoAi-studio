# Architecture — Phase 1

## 1. Shape of the system

```
┌──────────────────────────────────────────────────────────────────┐
│  Browser                                                         │
│  Next.js 15 App Router · React 19 · Tailwind · Framer Motion     │
└───────────────────────────┬──────────────────────────────────────┘
                            │ HTTPS/JSON  (Bearer JWT)
┌───────────────────────────▼──────────────────────────────────────┐
│  Backend — Express 5 + TypeScript            :4000               │
│  helmet · cors · compression · pino · rate-limit                 │
│  routes → middleware → services → adapters                       │
└──────┬────────────────────┬───────────────────┬──────────────────┘
       │                    │                   │
┌──────▼──────┐   ┌─────────▼────────┐  ┌───────▼───────────────┐
│ PostgreSQL  │   │ Redis + BullMQ   │  │ AI adapters           │
│ via Prisma 7│   │ (optional)       │  │ ├─ OllamaClient (real)│
└─────────────┘   └──────────────────┘  │ └─ placeholders       │
                                        └───────┬───────────────┘
                                                │ HTTP
                     ┌──────────────────────────▼───────────────┐
                     │ AI engine — FastAPI            :8000     │
                     │ capability reporting (Phase 1)           │
                     └──────────────────────────────────────────┘

                     ┌──────────────────────────────────────────┐
                     │ video-engine — FFmpeg/FFprobe wrapper    │
                     │ probing + inspection; rendering Phase 5  │
                     └──────────────────────────────────────────┘
```

## 2. Workspaces

| Package | Purpose | Consumed by |
|---|---|---|
| `@promoai/shared` | Types, Zod schemas, AI interfaces, product metadata | backend, frontend |
| `@promoai/database` | Prisma schema, generated client, seed | backend |
| `@promoai/backend` | REST API | frontend (HTTP) |
| `@promoai/frontend` | Web UI | browser |
| `video-engine` | Media operations (not a workspace; no npm deps) | future backend integration |
| `ai-engine` | Python inference service | backend (HTTP, optional) |

`shared` is the contract layer. The backend validates with the same Zod schema the frontend
uses, so the client cannot submit something the server rejects for a different reason.

## 3. Backend layering

```
src/
├── server.ts              process entry: config, listen, graceful shutdown
├── app.ts                 Express factory (testable, never binds a port)
├── config/env.ts          Zod-validated environment, .env loading, durations
├── lib/                   logger, errors, jwt, password, validate, respond
├── middleware/            auth (authenticate/requireRole), rate limiting
├── health/probes.ts       real probes: database, redis, llm, ffmpeg, comfyui, storage
├── queue/                 Redis connection + BullMQ queue factory
├── ai/
│   ├── adapters/          ollama.client.ts (real), placeholders.ts (honest stubs)
│   └── registry.ts        single resolution point for every AI capability
└── routes/                auth, projects, dashboard, avatars, videos, system, health
```

### Request lifecycle

1. `randomUUID` request id (or inbound `X-Request-Id`) → echoed in the response header.
2. `helmet` → `cors` (allow-list) → `compression` → `pino-http` logging.
3. Body parsing (1 MB JSON limit).
4. Rate limit (`/api/v1`), tighter limit on `/auth`.
5. Route handler: `parseBody/parseQuery/parseParams` (Zod) → Prisma → `ok(res, data)`.
6. Any thrown value reaches the single error handler, which maps it to
   `{ ok: false, error: { code, message, details? } }` and a correct status code.

### Error model

| Situation | Status | Code |
|---|---|---|
| Zod validation failure | 400 | `VALIDATION_ERROR` (+ field details) |
| Malformed JSON body | 400 | `INVALID_REQUEST_BODY` |
| Missing/invalid/expired token | 401 | `UNAUTHORIZED` |
| Accessing another user's resource | 403 | `FORBIDDEN` |
| Unknown id | 404 | `NOT_FOUND` |
| Duplicate email | 409 | `CONFLICT` |
| Database unreachable | 503 | `SERVICE_UNAVAILABLE` |
| Unimplemented capability | 503 | `SERVICE_UNAVAILABLE` with a reason |
| Rate limited | 429 | `RATE_LIMITED` |

## 4. AI adapter architecture

`shared/src/types/ai.ts` defines eight capabilities:

```
DocumentAnalyzer · GitHubAnalyzer · ProjectUnderstanding · MarketingScriptGenerator
StoryboardGenerator · AvatarGenerator · VoiceGenerator · VideoGenerator
```

Every adapter returns a `GenerationResult<T>` with `available: true` **only** when it
genuinely produced output:

```ts
type GenerationResult<T> =
  | { available: true;  status: 'completed';     output: T; provider; model?; durationMs }
  | { available: false; status: 'not_configured' | 'failed';
      provider: string; reason: string; remedy?: string; durationMs }
```

In Phase 1:

- `OllamaClient` is **real** — it lists models and performs completions. It is proven working
  against a live endpoint.
- All eight adapters return `not_configured` with a phase-specific remedy. None returns output.
- `getAIServices()` is the only place adapters are constructed, so replacement is one file.

### Why this matters

A caller cannot accidentally treat "not configured" as success: the discriminant forces it to
branch. The UI renders the same truth through `/api/v1/system/capabilities`.

## 5. Health model

`GET /health/full` returns per-component status:

| State | Meaning |
|---|---|
| `ok` | Probed and answered correctly |
| `degraded` | Answered, but not fully usable (e.g. LLM up, configured model missing) |
| `unavailable` | Probed and failed |
| `not_configured` | No endpoint configured (e.g. `COMFYUI_BASE_URL` empty) |

Each component carries a human-readable `detail` explaining the state and, where known, the
remedy. The database is the only component whose failure sets the readiness probe to 503.

## 6. Frontend structure

```
app/
├── layout.tsx              fonts, metadata, AuthProvider
├── page.tsx                landing (server) → LandingPage (client)
├── (auth)/login|register    centred auth layout
└── dashboard/
    ├── layout.tsx           DashboardShell (sidebar + guard)
    ├── page.tsx             stats + recent projects + engine availability
    ├── projects/            list, new, [id]
    ├── videos/  avatars/  settings/
components/  ui primitives, sidebar, project card, capability gate
lib/         api client, auth context, hooks, cn/format helpers
```

- `lib/api.ts` — single fetch wrapper: envelope parsing, bearer token, typed `ApiClientError`.
- `lib/auth-context.tsx` — session state, login/register/logout.
- `lib/hooks.ts` — `useCapabilities`, `useHealth`, `useDashboardStats`.
- `components/capability-gate.tsx` — renders the honest "not available yet" panel.

## 7. Execution modes

| Mode | Frontend/backend/DB/queue | LLM | Video & avatar models |
|---|---|---|---|
| `LOCAL` | This machine | Local Ollama | Unavailable (no CUDA) |
| `REMOTE_GPU` | This machine | Local or remote | Separate GPU host via `COMFYUI_BASE_URL` / `REMOTE_GPU_BASE_URL` |

Set by `AI_EXECUTION_MODE`; surfaced in health responses and the settings page.

## 8. Deliberate Phase 1 boundaries

Not implemented, and reported as such: document extraction, GitHub analysis, project
understanding, script generation, storyboard generation, avatar generation, voice synthesis,
video generation, rendering, background job processing.

What exists for them: database tables, TypeScript interfaces, adapter registry wiring, queue
plumbing, FFmpeg wrapper, UI surfaces with honest empty states.
