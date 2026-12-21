# Database Schema — Phase 1

PostgreSQL 16 · Prisma ORM 7.10.1 · schema at `database/prisma/schema.prisma`
Migration: `database/prisma/migrations/20261218114920_init/`

## Prisma 7 notes

Two changes from Prisma 6 that this project depends on:

1. `url` is **no longer allowed** in the `datasource` block. The CLI reads it from
   `database/prisma.config.ts` via `env('DATABASE_URL')`.
2. `PrismaClient` **requires a driver adapter**. `database/src/index.ts` constructs
   `new PrismaPg({ connectionString })` and passes it to the client.

Both read the same `DATABASE_URL`.

## Entity relationships

```
User ─┬─< Project ─┬─< UploadedFile ──< ProjectAnalysis
      │            ├─< ProjectAnalysis
      │            ├─< MarketingScript ──< Storyboard
      │            ├─< Storyboard
      │            ├─< VideoJob ──< GeneratedVideo
      │            └─< GeneratedVideo
      ├─< UploadedFile
      ├─< AIAvatar ──< VideoJob
      └─< VideoJob
```

## Models

### User → `users`
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | `default(uuid())` |
| email | text UNIQUE | lower-cased by the API before storage |
| passwordHash | text | bcrypt, cost 12 |
| name | text | |
| role | `UserRole` | `USER` \| `ADMIN` |
| avatarUrl | text? | |
| settings | json? | `AppSettings` |
| lastLoginAt | timestamptz? | |
| createdAt / updatedAt | timestamptz | |

Index: `createdAt`.

### Project → `projects`
| Column | Type | Notes |
|---|---|---|
| id | uuid PK | |
| userId | uuid FK → users | `ON DELETE CASCADE` |
| name | text | |
| description | text? | |
| status | `ProjectStatus` | default `DRAFT` |
| sourceType | `InputSourceType`? | |
| thumbnailUrl | text? | |
| deletedAt | timestamptz? | soft delete |
| createdAt / updatedAt | timestamptz | |

Indexes: `(userId, updatedAt)`, `(userId, status)`, `deletedAt`.

### UploadedFile → `uploaded_files`
`projectId?` (FK, cascade), `userId` (FK, cascade), `originalName`, `storedPath`, `mimeType`,
`sizeBytes` (int), `checksum?`, `sourceType`, `createdAt`.
Indexes: `(projectId, createdAt)`, `userId`, `checksum` (dedupe in Phase 2).

### ProjectAnalysis → `project_analyses`
`projectId` (FK, cascade), `uploadedFileId?` (FK, set null), `sourceType`, `status`
(`AnalysisStatus`), `report` (json — full `ProjectUnderstandingReport`), `summary?`, `model?`,
`provider?`, `errorMessage?`, `startedAt?`, `completedAt?`, timestamps.
Indexes: `(projectId, createdAt)`, `status`.

`report` stays `NULL` until Phase 2 produces a real analysis — the API never writes a
placeholder report.

### MarketingScript → `marketing_scripts`
`projectId` (FK), `version`, `title`, `fullText`, `config` (json — `ScriptConfig`),
`sections` (json — hook/body/CTA), `language`, `durationSeconds?`, `provider?`, `model?`,
`isApproved`, `approvedAt?`, timestamps.
Unique: `(projectId, version)` — every regeneration creates a new version, nothing is lost.

### Storyboard → `storyboards`
`projectId` (FK), `scriptId` (FK), `version`, `title?`, `scenes` (json — `ScenePlan[]`),
`totalDurationSeconds?`, `isApproved`, `approvedAt?`, `provider?`, `model?`, timestamps.
Unique: `(scriptId, version)`. Index on `isApproved` supports the Phase 3 gate that blocks
video generation until a storyboard is approved.

### AIAvatar → `ai_avatars`
`userId` (FK), `name`, `gender` (`AvatarGender`), `appearance`, `outfit`, `background`,
`previewImageUrl?`, `previewPath?`, `status` (`AvatarStatus`), `consentConfirmed`,
`consentRecordedAt?`, `provider?`, timestamps.
Indexes: `(userId, createdAt)`, `status`.
`consentConfirmed` + `consentRecordedAt` implement the requirement that voice/image cloning
needs explicit permission from the owner.

### VideoJob → `video_jobs`
`projectId` (FK), `userId` (FK), `storyboardId?` (FK, set null), `avatarId?` (FK, set null),
`status` (`JobStatus`), `provider?`, `model?`, `remoteJobId?`, `progress` (int 0–100),
`params` (json), `errorCode?`, `errorMessage?`, `queuedAt`, `startedAt?`, `completedAt?`,
timestamps.
Indexes: `(projectId, createdAt)`, `(userId, status)`, `status`.
`remoteJobId` holds the real BullMQ/ComfyUI id and stays `NULL` unless a job was actually
submitted — `progress` is never advanced without a real backend update.

### GeneratedVideo → `generated_videos`
`projectId` (FK), `videoJobId?` (FK, set null), `title`, `filePath`, `thumbnailPath?`,
`mimeType` (default `video/mp4`), `sizeBytes` (BigInt), `durationSeconds?`, `width?`, `height?`,
`fps?`, `aspectRatio?` (`AspectRatio`), `status` (`JobStatus`), `qualityReport` (json),
timestamps.
Indexes: `(projectId, createdAt)`, `status`.

`sizeBytes` is `BigInt`; it is serialised as a number in API responses.

## Enums

| Enum | Values |
|---|---|
| `UserRole` | `USER`, `ADMIN` |
| `ProjectStatus` | `DRAFT`, `ANALYZING`, `ANALYZED`, `SCRIPT_GENERATED`, `STORYBOARD_READY`, `PRODUCING`, `COMPLETED`, `FAILED`, `ARCHIVED` |
| `InputSourceType` | `GITHUB`, `ZIP`, `PDF`, `DOCX`, `TEXT`, `MARKDOWN`, `DESCRIPTION` |
| `AnalysisStatus` | `PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `NOT_CONFIGURED` |
| `AvatarStatus` | `AVAILABLE`, `PROCESSING`, `UNAVAILABLE` |
| `AvatarGender` | `MALE`, `FEMALE`, `NONBINARY` |
| `JobStatus` | `QUEUED`, `RUNNING`, `COMPLETED`, `FAILED`, `CANCELLED`, `NOT_CONFIGURED` |
| `AspectRatio` | `RATIO_16_9`, `RATIO_9_16`, `RATIO_1_1`, `RATIO_4_5` |

## Commands

```powershell
npm run db:generate   # regenerate the client after schema edits
npm run db:migrate    # create + apply a migration (development)
npm run db:push       # sync schema without a migration (prototyping)
npm run db:seed       # idempotent demo data
npm run db:studio     # browse the data
```

## Verified state

```
$ psql -h 127.0.0.1 -p 5433 -U promoai -d promoai -c "\dt"
 _prisma_migrations | ai_avatars | generated_videos | marketing_scripts | project_analyses
 projects | storyboards | uploaded_files | users | video_jobs
(10 rows)
```
