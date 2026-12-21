# Phase 3 Completion Report — Scripting and Storyboarding

**Status: COMPLETE.** Verified end-to-end against a live Ollama model.

Date: 2026-12-19 · Windows 11 · Node 26.13.1 · PostgreSQL 16.16 · Ollama `qwen2.5:3b`

---

## 1. Deliverables against the Phase 3 brief

| Requirement | Status | Evidence |
|---|---|---|
| Marketing script generation | ✅ | `adapters/script-generator.ts` — real LLM output, Zod-validated |
| Hook / body / call-to-action structure | ✅ | stored separately in `MarketingScript.sections` |
| Script configuration (duration, style, tone, audience, platform, aspect ratio, language, presenter) | ✅ | `scriptConfigSchema` in `shared/src/schemas/script.ts` |
| Honest spoken-duration estimate | ✅ | computed from word count at 2.5 words/s, never taken from the model |
| Length warnings | ✅ | warns when the script drifts >25% over or <60% under the target |
| Script versioning | ✅ | every run creates a new `version`; nothing is overwritten |
| Script editing | ✅ | `PATCH` on unapproved scripts only |
| Script approval gate | ✅ | only one approved script per project; approved scripts are immutable |
| Storyboard generation | ✅ | `adapters/storyboard-generator.ts` — scene-by-scene plan |
| Scene fields (dialogue, camera, background, visuals, animation, on-screen text, transition, voice-over) | ✅ | full `ScenePlan` populated |
| Scene numbering | ✅ | computed server-side; the model's numbering is ignored |
| Timeline validation | ✅ | warns when scene durations drift from the request |
| Dialogue coverage validation | ✅ | warns when the storyboard drops script dialogue |
| Storyboard approval gate | ✅ | blocks video generation until approved |
| Storyboard requires an approved script | ✅ | enforced in the service (400, not just hidden in the UI) |
| Frontend UI | ✅ | `script-panel.tsx`, `script-card.tsx`, `storyboard-card.tsx` |
| Capability reporting | ✅ | `scriptGeneration` / `storyboardGeneration` now report `ollama` |

## 2. Verified runs (live, not mocked)

| Check | Result |
|---|---|
| Script from analysis | ✅ v1, `COMPLETED`, 14.7 s — hook/body/CTA, `durationSeconds: 17` |
| Under-length warning | ✅ *"only about 17s long, well under the 30s requested"* |
| Storyboard before approval | ✅ **blocked** — `400 "Approve the script before building a storyboard from it."` |
| Script approval | ✅ v1 `isApproved: true` with timestamp |
| Storyboard generation | ✅ v1, 2 scenes, truthful `totalDurationSeconds`, duration warning |
| Storyboard approval | ✅ project status → `STORYBOARD_READY` |
| Second script run | ✅ v2 created; **v1 stayed approved and intact** |
| Edit unapproved script | ✅ v2 call-to-action updated |
| Edit approved script | ✅ **refused** — `409 "This script is approved and cannot be edited."` |
| Project detail payload | ✅ returns `latestScript` + `latestStoryboard` |

## 3. Static verification

| Check | Result |
|---|---|
| `tsc --noEmit` backend | ✅ clean |
| `tsc --noEmit` frontend | ✅ clean |
| `vitest run` backend | ✅ **53/53 passing** (up from 49) |
| New Phase 3 tests | ✅ missing model → `not_configured`; bad schema rejected; duration self-derived; scene numbering self-assigned |

## 4. Bug found and fixed during verification

`ProjectAnalysis` has no `userId` column — ownership is held by the project relation. The
analysis lookup in `script.service.ts` initially filtered on `userId` and produced a Prisma
`PrismaClientValidationError` (HTTP 500) on the first live script request. Fixed by scoping
through `project: { userId, deletedAt: null }`. Typechecking did not catch this; only the live
run did.

## 5. Known limitations

- **The 3B model is the quality ceiling.** It writes structurally valid scripts, but the demo
  output uses weak hooks ("Say goodbye to manual invoice processing"), lists technology names
  inside spoken dialogue, and produced a 2-scene / 6 s storyboard for a 30 s target. The honest
  warnings surface all of this rather than hiding it. A 7–8B model would materially improve both.
- **No scene regeneration.** Rebuilding a storyboard regenerates every scene; individual scenes
  cannot be re-rolled. Editing scenes by hand is not implemented — only whole-script edits.
- **Generation is synchronous.** A script or storyboard occupies the request for 15–40 s on CPU.
- **Regeneration does not supersede old approvals automatically.** Generating v2 leaves v1
  approved until the user approves v2, which is deliberate but worth knowing.

## 6. Approval gate

Phase 3 is complete and verified. **Phase 4 (voice narration and presenter) was subsequently
completed** — see [`phase-4/PHASE_4_REPORT.md`](../phase-4/PHASE_4_REPORT.md). Voice is real;
presenter animation is CUDA-gated and reports its absence honestly.
