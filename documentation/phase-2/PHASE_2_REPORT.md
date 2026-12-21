# Phase 2 Completion Report — Project Intelligence Engine

**Status: COMPLETE.** Verified end-to-end against a live Ollama model.

Date: 2026-12-19 · Windows 11 · Node 26.13.1 · PostgreSQL 16.16 · Ollama `qwen2.5:3b`

---

## 1. Deliverables against the Phase 2 brief

| Requirement | Status | Evidence |
|---|---|---|
| File upload (PDF, DOCX, MD, TXT, ZIP) | ✅ | `POST /api/v1/projects/:id/files`, raw body + `X-File-Name` |
| Source-type detection | ✅ | `.md` upload classified as `MARKDOWN` |
| Checksum de-duplication | ✅ | identical file in a project reuses the existing row |
| Real PDF text extraction | ✅ | `ai/extract/document.ts`; corrupt PDF reported as error, not empty text |
| Real DOCX / Markdown / text extraction | ✅ | covered by unit tests |
| ZIP archive extraction, hardened | ✅ | `ai/extract/zip.ts` — entry/byte caps, dependency dirs and binaries skipped, path-traversal safe |
| GitHub analysis via REST API | ✅ | facts from the public API; token optional, only raises rate limit |
| GitHub URL validation | ✅ | invalid URL surfaces as `400`, not a failed analysis row |
| LLM project understanding | ✅ | structured, schema-validated report from Ollama |
| Evidence-backed features | ✅ | each feature carries `evidence` quotes from the source material |
| Honest confidence + unverified claims | ✅ | fallback model reports `confidence: "low"` and lists unverified claims |
| Analysis persistence | ✅ | a `ProjectAnalysis` row is written for **every** attempt |
| Analysis UI (upload panel, source picker, report card) | ✅ | `upload-panel.tsx`, `analysis-panel.tsx`, `analysis-report.tsx` |
| Synchronous execution (no Redis needed) | ✅ | `runProjectAnalysis()` is the single entry point a worker would call later |
| No fabricated reports | ✅ | a failed run persists `report: NULL` |

## 2. Verified runs (live, not mocked)

All runs went through the real backend on `:4000` and the real `qwen2.5:3b` model.

| Source | Status | Duration | Outcome |
|---|---|---|---|
| Project description | `COMPLETED` | 16.3 s | Summary, purpose, audience; empty arrays where the source said nothing |
| GitHub `octocat/Hello-World` | `COMPLETED` | 19.1 s | 1 feature with evidence, technologies, audience |
| Uploaded Markdown file | `COMPLETED` | 37.0 s | 4 features with verbatim evidence quotes, full tech stack, 3 audience segments |
| Private/nonexistent repo | `FAILED` | 1.4 s | `"Repository not found, or it is private."` — no report written |

**Quality caveat:** `qwen2.5:3b` is the smallest usable instruct model. The reports are
structurally correct and evidence-grounded, but `confidence` is honestly `low` and invented
benefits ("Improves efficiency", "Reduces errors") appear in `mainBenefits` on thinner inputs.
A 7–8B model would materially improve this; that is a model download and needs explicit approval.

## 3. Static verification

| Check | Result |
|---|---|
| `tsc --noEmit` backend | ✅ clean |
| `tsc --noEmit` frontend | ✅ clean |
| `vitest run` backend | ✅ 49/49 passing (2 files) |
| Redis | not running; irrelevant to Phase 2, which is synchronous by design |

## 4. Known limitations

- **Analysis is synchronous.** A large ZIP or a slow model blocks the request. The UI states
  this ("can take up to a couple of minutes on CPU"). Moving it onto BullMQ requires Redis.
- **No progress reporting** while an analysis runs — deliberate, per "never display fake progress".
- **Redis still not installed.** Queue code exists and has never processed a job.
- **3B model quality** as described in §2.
- **Upload content-type is strict.** The route consumes only `application/octet-stream`; a
  request with another `Content-Type` is never buffered and the connection hangs rather than
  returning a fast `415`. Worth tightening.

## 5. Approval gate

Phase 2 is complete and verified. **Phase 3 (scripting and storyboarding) was subsequently
completed** — see [`phase-3/PHASE_3_REPORT.md`](../phase-3/PHASE_3_REPORT.md).
