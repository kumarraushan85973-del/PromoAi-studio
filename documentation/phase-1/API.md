# API Reference — v1

Base URL: `http://127.0.0.1:4000`

## Response envelope

Every response uses one of these two shapes.

```jsonc
// success
{ "ok": true, "data": { /* endpoint specific */ } }

// failure
{
  "ok": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid request body",
    "details": [{ "path": "password", "message": "Password must be at least 10 characters" }]
  }
}
```

Header `X-Request-Id` is always present and correlates with server logs.

## Authentication

Send the JWT as `Authorization: Bearer <token>`.
Claims: `sub` (user id), `email`, `role`. Issuer/audience/lifetime from the environment.

---

## Health

### `GET /health`
Liveness. Always 200 while the process is up.

```json
{ "ok": true, "data": { "status": "ok", "service": "PromoAI Studio", "version": "0.1.0", "uptimeSeconds": 42 } }
```

### `GET /health/ready`
Readiness. **200** when PostgreSQL responds, **503** otherwise.

### `GET /health/full`
Full component report. Always 200 (the body carries the state).

```json
{
  "ok": true,
  "data": {
    "status": "degraded",
    "service": "PromoAI Studio",
    "version": "0.1.0",
    "executionMode": "LOCAL",
    "uptimeSeconds": 128,
    "timestamp": "2026-12-18T11:51:21.473Z",
    "components": [
      { "name": "database", "state": "ok", "detail": "PostgreSQL reachable", "latencyMs": 72 },
      { "name": "redis",   "state": "unavailable", "detail": "Redis unavailable at redis://127.0.0.1:6379 ..." },
      { "name": "llm",     "state": "ok", "detail": "Connected. Model qwen2.5:3b installed.",
        "meta": { "models": ["qwen2.5:1.5b", "qwen2.5:3b"] } },
      { "name": "ffmpeg",  "state": "ok", "detail": "ffmpeg version N-129398-..." },
      { "name": "ffprobe", "state": "ok", "detail": "ffprobe version N-129398-..." },
      { "name": "comfyui", "state": "not_configured", "detail": "Endpoint not configured..." },
      { "name": "storage", "state": "ok", "detail": "Writable: ../storage" }
    ]
  }
}
```

Component states: `ok` · `degraded` · `unavailable` · `not_configured`.

---

## Auth

### `POST /api/v1/auth/register` → 201
```json
{ "email": "you@company.com", "password": "Str0ngPassword", "name": "Ada Lovelace" }
```
Password rules: ≥10 chars, upper, lower, digit. Returns `{ token, expiresAt, user }`.
- **409** if the email already exists.

### `POST /api/v1/auth/login` → 200
```json
{ "email": "you@company.com", "password": "Str0ngPassword" }
```
- **401** `Invalid email or password` (identical for unknown account and wrong password).

### `GET /api/v1/auth/me` → 200 *(auth)*
Returns the current `PublicUser`.

```json
{ "id": "uuid", "email": "...", "name": "...", "role": "USER", "avatarUrl": null, "createdAt": "ISO" }
```

---

## Projects *(all require auth)*

### `GET /api/v1/projects`
Query: `page` (≥1, default 1), `pageSize` (1–100, default 12), `status`, `search`.

```json
{ "items": /* ProjectSummary[] */, "page": 1, "pageSize": 12, "total": 3, "totalPages": 1 }
```

`ProjectSummary`:
```json
{
  "id": "uuid", "name": "Invoice SaaS", "description": "…", "status": "DRAFT",
  "thumbnailUrl": null, "sourceType": "DESCRIPTION",
  "createdAt": "ISO", "updatedAt": "ISO",
  "counts": { "files": 0, "scripts": 0, "storyboards": 0, "videos": 0 }
}
```

### `POST /api/v1/projects` → 201
```json
{ "name": "Invoice SaaS", "description": "optional", "sourceType": "DESCRIPTION" }
```
`sourceType` ∈ `GITHUB | ZIP | PDF | DOCX | TEXT | MARKDOWN | DESCRIPTION`.

### `GET /api/v1/projects/:id` → 200
Adds `files[]` and `latestAnalysis` (null when no analysis has run).

### `PATCH /api/v1/projects/:id` → 200
Any of `name`, `description`, `status`.

### `DELETE /api/v1/projects/:id` → 204
Soft delete: sets `deletedAt` and status `ARCHIVED`. Artifacts and history are retained.

Project status values: `DRAFT · ANALYZING · ANALYZED · SCRIPT_GENERATED · STORYBOARD_READY · PRODUCING · COMPLETED · FAILED · ARCHIVED`

---

## Dashboard *(auth)*

### `GET /api/v1/dashboard/stats`
```json
{
  "projects": { "total": 2, "byStatus": { "DRAFT": 2 } },
  "videos":   { "total": 0, "byStatus": {} },
  "avatars":  { "total": 0 },
  "storage":  { "usedBytes": 0 },
  "recentProjects": [ /* ProjectSummary[] */ ],
  "recentVideos": [ { "id": "uuid", "title": "…", "status": "QUEUED", "createdAt": "ISO", "projectId": "uuid" } ]
}
```
All values are real database aggregates.

---

## Presenters *(auth)*

### `GET /api/v1/avatars` → `AvatarSummary[]`

### `POST /api/v1/avatars` → 201
```json
{
  "name": "Nova", "gender": "female",
  "appearance": "Professional, mid-30s", "outfit": "Navy blazer",
  "background": "Modern studio", "consentConfirmed": true
}
```
`consentConfirmed` must be exactly `true` — the consent record is required before any
presenter image may be animated (Phase 4).

### `DELETE /api/v1/avatars/:id` → 204

Presenters created in Phase 1 are stored with status `UNAVAILABLE`; no image is generated.

---

## Videos *(auth)*

### `GET /api/v1/videos`
Paginated `VideoSummary[]`. Returns only real renders. Every item carries the measured quality
report (`quality`, or `null` when the file was rendered before Phase 6 and has not been re-checked).

### `POST /api/v1/projects/:id/videos` *(Phase 5 render, Phase 6 measurement)*
```json
{ "narrationId": "uuid (optional)", "transitionSeconds": 0.5 }
```
Renders the **approved** storyboard to an MP4 and measures the result before answering. HTTP stays
`200`: `outcome.succeeded` says whether a file was produced, and `outcome.reason` explains a refusal
(unapproved storyboard, second active job, missing FFmpeg).

```json
{
  "video": {
    "id": "uuid", "durationSeconds": 8, "width": 1920, "height": 1080, "aspectRatio": "16:9",
    "fileUrl": "/api/v1/projects/<id>/videos/<videoId>/file",
    "thumbnailUrl": "/api/v1/projects/<id>/videos/<videoId>/thumbnail",
    "quality": {
      "status": "PASS", "provider": "ffprobe+ffmpeg", "checkedAt": "ISO",
      "checks": [ { "id": "resolution", "label": "Resolution", "status": "PASS", "detail": "1920x1080 (expected 1920x1080 for 16:9)", "measured": { "width": 1920, "height": 1080, "expectedWidth": 1920, "expectedHeight": 1080 } } ],
      "warnings": [],
      "render": { "sceneCount": 3, "hasAudio": false, "subtitles": "burned", "transitionSeconds": 0.5 }
    },
    "warnings": ["Rendered without narration: no audio track was added."]
  },
  "outcome": { "succeeded": true, "status": "completed", "reason": null, "remedy": null }
}
```

### `GET /api/v1/projects/:id/videos`
All renders for one project, newest first. Same `VideoSummary` shape.

### `POST /api/v1/projects/:id/videos/:videoId/validate`
Re-measures an already-rendered file and overwrites its stored report. Used for videos rendered
before quality validation existed; `quality: null` in a list response means "not checked yet".
Returns `{ video, quality }`. Another user's video answers `404 Video not found for this project`.
A video rendered before thumbnails existed also gets its preview frame extracted here.

### `GET /api/v1/projects/:id/videos/:videoId/thumbnail`
The preview frame extracted from the file (`image/jpeg`, 640 px wide), or
`404 No thumbnail has been extracted for this video`. Accepts `?token=<jwt>` for the same reason as
the stream below; `thumbnailUrl` is `null` in a summary when no frame has been extracted yet.

### `GET /api/v1/projects/:id/videos/:videoId/file`
Streams the stored MP4 with `Range` support (`206 Partial Content`). This is the one endpoint that
also accepts the token as a query parameter — `?token=<jwt>` — because a `<video>` element and a
plain download link cannot set an `Authorization` header. The header still wins when both are sent,
and the token is redacted from the request log.

### `POST /api/v1/videos/jobs`
Generative (diffusion) video is still **503** — nothing on this host can run it.

```json
{
  "ok": false,
  "error": {
    "code": "SERVICE_UNAVAILABLE",
    "message": "Video generation is not available yet. No video job was created.",
    "details": [
      { "path": "videoGenerator", "message": "comfyui: …" },
      { "path": "executionMode", "message": "AI_EXECUTION_MODE=LOCAL. Phase 5 adds the ComfyUI-backed video engine; Phase 4 adds presenter animation." }
    ]
  }
}
```

---

## System

### `GET /api/v1/system/capabilities` *(public)*
```json
{
  "executionMode": "LOCAL",
  "capabilities": {
    "documentAnalysis":     { "available": false, "provider": "placeholder", "detail": "Document extraction engine is not implemented in Phase 1. Phase 2 adds PDF/DOCX/Markdown text extraction." },
    "githubAnalysis":       { "available": false, "provider": "placeholder", "detail": "…" },
    "projectUnderstanding": { "available": false, "provider": "placeholder", "detail": "…" },
    "scriptGeneration":     { "available": false, "provider": "placeholder", "detail": "…" },
    "storyboardGeneration": { "available": false, "provider": "placeholder", "detail": "…" },
    "avatarGeneration":     { "available": false, "provider": "placeholder", "detail": "…" },
    "voiceGeneration":      { "available": false, "provider": "placeholder", "detail": "…" },
    "videoGeneration":      { "available": false, "provider": "placeholder", "detail": "…" },
    "backgroundJobs":       { "available": false, "provider": null, "detail": "Redis unavailable at …" }
  }
}
```

### `GET /api/v1/system/settings` *(auth)*
### `PUT /api/v1/system/settings` *(auth)*
```json
{ "executionMode": "LOCAL", "theme": "dark", "defaultLanguage": "en",
  "defaultAspectRatio": "16:9", "telemetryEnabled": false }
```

---

## AI engine (FastAPI, port 8000)

| Endpoint | Result |
|---|---|
| `GET /` | service banner |
| `GET /health` | same component model as the backend |
| `GET /capabilities` | `llmAnalysis`, `textToImage`, `avatarAnimation`, `voiceSynthesis`, `videoGeneration` |
| `POST /generate` | **501** with `{ error: "not_implemented", phase: "1 of 6", remedy }` |

## Rate limits

`/api/v1/*` — `RATE_LIMIT_MAX` per `RATE_LIMIT_WINDOW_MS` (default 300 / 15 min).
`/api/v1/auth/*` — `AUTH_RATE_LIMIT_MAX` (default 20 / 15 min).
Exceeding either returns **429** `RATE_LIMITED`.
