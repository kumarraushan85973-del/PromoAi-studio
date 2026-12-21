# Phase 6 Completion Report — Quality Validation and Polish

**Status: COMPLETE.** Every rendered video is now measured from the file itself, graded against
what the storyboard promised, and reported honestly — including the cases where the measurement
could not run. Two real defects were found by testing in a browser rather than by reading code:
video playback in the UI never worked, and the stored report named the wrong tool as its provider.
Both are fixed and pinned.

Date: 2026-12-20 · Windows 11 · Node 26.13.1 · FFmpeg N-129398 · PostgreSQL 16.16

---

## 1. What Phase 6 adds

The renderer already recorded what FFmpeg reported *while encoding*. That is not evidence: an
encoder can be wrong, a file can be truncated after it is written, and a muxed narration can be
silent. Phase 6 re-opens the finished MP4 with `ffprobe`/`ffmpeg` and asks independent questions.

| Check | Question it answers | Measured with |
|---|---|---|
| `file` | Does a non-empty file exist and can it be read? | `stat`, `ffprobe` |
| `resolution` | Are the pixels what the aspect ratio promised? | `ffprobe` stream |
| `frame-rate` | Is the frame rate the one that was requested? | `ffprobe` `avg_frame_rate` |
| `codec` | Will a normal player open it (h264 / yuv420p)? | `ffprobe` stream |
| `duration` | Was the render truncated or did it drop frames? | `ffprobe` format duration |
| `audio` | Is narration present, and actually audible? | `ffmpeg -af volumedetect` |
| `narration-sync` | Does the picture match the spoken length? | both durations |
| `black-frames` | Did a scene render nothing? | `ffmpeg -vf blackdetect` |

Rules that matter more than the checks themselves:

- **A check that cannot be measured is a WARN, never a PASS.** If `volumedetect` or `blackdetect`
  fails, the report says so and the status drops; it never silently reads as healthy.
- **Worst status wins.** One FAIL fails the report, one WARN warns it.
- **The numbers are attached.** Each check carries the raw measurement it was derived from, so the
  UI can show `1920x1080 (expected 1920x1080 for 16:9)` rather than a tick.
- **Old rows are not retro-labelled.** A video rendered before this phase has render metadata but
  no checks; it is reported as *not validated* and offers a re-check instead of pretending.

## 2. Deliverables

| Requirement | Status | Evidence |
|---|---|---|
| Independent measurement of every render | ✅ | `services/video-quality.service.ts`; runs inside `renderProjectVideo` |
| **Timeline fitted to the narration, so no speech is cut off** | ✅ | `fitSceneDurationsToNarration`; 6 unit tests; real project 13 s → 24.2 s |
| Grading rules, pure and unit-tested | ✅ | `gradeVideo`, 11 new tests |
| Quality report persisted with the video | ✅ | `GeneratedVideo.qualityReport` (JSONB, written by both render paths) |
| Report returned by every video endpoint | ✅ | `toVideoSummary` attaches it to project, project-list and `/videos` payloads |
| Re-validation endpoint | ✅ | `POST /api/v1/projects/:id/videos/:videoId/validate` |
| Ownership enforced on re-validation | ✅ | returns `404 "Video not found for this project"` for another user |
| Quality panel in the UI | ✅ | `components/quality-panel.tsx`, mounted by `render-panel.tsx` |
| Library-level quality badge | ✅ | `app/dashboard/videos/page.tsx` — measured status, or "Not quality-checked" |
| In-browser playback of the rendered file | ✅ | fixed this phase; `<video>` loads 1920×1080 metadata, range requests served `206` |
| Honest failure when inspection throws | ✅ | render still stores the file and records `WARN` "Quality validation could not run" |

## 3. Verified runs (live)

### 3.1 Renderer plus measurement, with defects injected

A throwaway harness rendered 3 scenes × 3 s (16:9, 30 fps, 0.5 s cross-fades) and then re-measured
five variants of it, to prove the checks catch real damage rather than describing a healthy file:

| Variant | Result |
|---|---|
| Healthy render | ✅ **PASS**, 7 checks, `1920x1080`, `8.00s` vs `8.00s` planned, 725 263 bytes, `h264/yuv420p`, no black stretch |
| Truncated to 3 s with `-c copy` | ✅ **FAIL** — `Duration: 3.07s vs 8.00s planned (4.93s difference)` |
| Real video + silent AAC track | ✅ **FAIL** — `Audio: Audio track is silent (mean level -91.0 dB, threshold -50 dB)` |
| Graded as 1:1 | ✅ **FAIL** — `Resolution: 1920x1080 (expected 1080x1080 for 1:1)` |
| Real 220 Hz narration, 7.5 s | ✅ **PASS** — `Audio present, mean level -21.1 dB`, max `-18.0 dB` |
| Work directory after the healthy render | ✅ empty — clips and the generated SRT are cleaned up |

A healthy file passes; four different kinds of damage fail, each naming the measurement that
caught it. This is the difference between a validator and a rubber stamp.

### 3.2 Through the HTTP API

| Step | Result |
|---|---|
| `POST /api/v1/projects/:id/videos` | ✅ `200`, `outcome.completed`, `quality.status: PASS`, 7 checks, warning "Rendered without narration: no audio track was added." |
| `POST .../videos/:videoId/validate` | ✅ `200`, `PASS`, 7 checks re-measured from the stored file |
| Pre-Phase-6 row in `GET .../videos` | ✅ `quality: null` and the old warnings preserved — reported as *not validated*, not as passing |
| Validating that pre-Phase-6 row | ✅ `200`, real report (`PASS`) rebuilt from the job's storyboard and narration |
| Another user validating the same video | ✅ `404 "Video not found for this project"` |
| Quality check cost | ✅ ≈0.5 s for the 8 s file (render 05:31:12.987 → measured 05:31:13.467) |

### 3.3 In a real browser (Playwright, live dev stack)

| Step | Result |
|---|---|
| Video library | ✅ both renders listed; measured row shows `Quality: passed`, pre-Phase-6 row shows `Not quality-checked` |
| Project page with an unvalidated video | ✅ "This video has not been quality-checked." + **Run quality check** |
| Clicking that button | ✅ panel renders 7 check rows, provider `ffprobe+ffmpeg`, detail `1920x1080` |
| Playback | ✅ `<video>` reaches `readyState 4`, `videoWidth 1920 × 1080`, served from the API with `206 Partial Content` |
| Console | ✅ **0 errors** (was 4 × 404 before the playback fix) |

### 3.4 Narration that outlasts the storyboard

The same project the user reported, re-rendered after the fix (5 scenes, 25 s of speech):

| Step | Before | After |
|---|---|---|
| Picture length | 13.0 s (5 × 3 s − 4 × 0.5 s fades) | **24.2 s** (5 × 5.239 s − 4 × 0.5 s fades) |
| Audio in the file | 12.96 s — **12 s of speech cut off** | 24.20 s — the whole narration |
| `narration-sync` | ❌ FAIL, `13.0s vs 25.0s (12.0s drift)` | ✅ PASS, `24.2s vs 24.2s (0.0s drift)` |
| Last 2 s of audio | (missing) | audible, mean **−16.7 dB** |
| Overall | FAIL | **PASS**, 8/8 checks |

Note that re-validating the *old* file correctly still reports FAIL — the file really is broken, and
the validator does not rewrite history. Only a re-render produces a correct video.

## 4. Static verification

| Check | Result |
|---|---|
| `tsc --noEmit` (shared, database, backend, frontend) | ✅ clean |
| `vitest run` backend | ✅ **106/106 passing** (up from 100; 6 new fit-to-narration tests) |
| `next build` | ✅ 12 routes, `/dashboard/videos` 3.55 kB |
| `scripts/smoke-test.ps1` | ✅ ALL SMOKE CHECKS PASSED |
| `scripts/browser-smoke-test.py` | ✅ ALL BROWSER CHECKS PASSED, 0 console errors |

## 5. Bugs found and fixed during verification

**Narration longer than the picture had its tail silently deleted.** Found on a real project
(5 scenes × 3 s against 25.0 s of speech). The mux ran `apad` + `-shortest`, which pads audio that
is *too short* but truncates it when it is *too long*: the file was 13.0 s, the narration 25.0 s, and
**12 s of speech — nearly half the script — was thrown away**. Every other check passed, so the only
symptom was one FAIL row. Fixed by fitting the timeline to the audio instead: `fitSceneDurationsToNarration`
scales every scene by the same factor (preserving relative pacing) and re-plans the cross-fade chain
until the picture covers the speech, iterating because the chain is only piecewise linear once short
scenes clamp the fades. It only ever scales *up* — compressing scenes would squeeze the on-screen
text, and padding already covers the short-narration case. Both numbers are recorded in the report
(`render.plannedDurationSeconds`, `render.narrationSeconds`) so re-validation grades against the
timeline that was actually built. Measured on the real project afterwards: **24.2 s picture, 24.2 s
narration, 0.0 s drift, every check PASS**, with the audio confirmed audible in the final two
seconds (mean −16.7 dB) — the tail is there now.

**In-browser playback and download never worked.** `VideoSummary.fileUrl` is an API-relative path
(`/api/v1/projects/.../file`), so `<video src>` and the download link resolved against the
*frontend* origin (`:3000`) and 404'd — and even with the right origin, a media element cannot send
an `Authorization` header. Both are fixed: `mediaUrl()` in `lib/api.ts` builds the absolute backend
URL and appends the token, `authenticateMedia` accepts `?token=` **for the video-stream route only**,
and `renderRoutes` is now mounted before the other `/projects` routers — those authenticate every
request that passes through them, so they were rejecting the media request before its own handler
ever ran. Verified end to end: `readyState 4`, `206 Partial Content`, zero console errors.

**The stored report named the wrong provider.** Both render paths overwrote
`quality.provider` with `ffmpeg-compositor` — the thing that *wrote* the file, not the tools that
*measured* it — while the live response said `ffprobe+ffmpeg`. A row therefore changed its own
provenance as it went through a round trip. The provider now always names the measuring tools, and
the renderer is recorded separately under `render`.

**The media token would have been written to the logs.** Putting a token in a URL means it lands in
every request line and error path. `redactUrlToken()` now scrubs it in the pino-http request
serializer, in the central error handler's `path`, and in the 404 handler's message; a regression
test covers the redaction.

**Two stale test assertions.** `smoke-test.ps1` still asserted that video generation is unavailable
(true in Phase 1, false since Phase 5) — it now checks for the CPU compositor with the CUDA caveat.
`browser-smoke-test.py` read a client-rendered checklist before it had painted; it now waits for it.

## 6. Known limitations

- **The token travels in the URL for video streams.** Scoped to one route, redacted from the logs,
  short-lived, and the alternative (a `Blob` fetch) would download the whole file before playback
  and lose range scrubbing. The clean fix remains httpOnly cookies + CSRF, which Phase 1 flagged
  and this phase did **not** do.
- **Validation is synchronous.** It adds ≈0.5 s to a short render and blocks the request; a long
  video costs more, since `volumedetect` and `blackdetect` decode the whole file.
- **The checks are structural, not aesthetic.** Resolution, codec, duration, audio level, black
  stretches and sync — nothing about whether the composition looks good. No scene-level visual
  comparison, no typography or contrast checks.
- **`blackdetect` has thresholds.** `pix_th=0.10` and `d=0.5` mean a half-second black flash or a
  dark-but-not-black scene passes unnoticed.
- **Narration sync now measures the fit, not a fix.** Scenes are stretched to cover the speech, so
  a storyboard whose durations describe a third of the script becomes three times slower rather
  than being regenerated; the report says so and warns past 2.5×. The right cure is a storyboard
  whose scene durations come from the measured narration in the first place.
- **One report per video.** Re-validating overwrites the previous report; there is no history of
  when a file started failing.
- **No music, no per-scene manifest.** Thumbnails were added *after* this phase: a render now
  stores a frame extracted from the finished file (`thumbnailPath`), served at
  `/videos/:videoId/thumbnail` and shown in the library and as the player poster; re-validating an
  older row backfills one. Music is still absent, and only the project page exposes the full report
  (the library shows the status badge).
- **Redis is still absent**, so background jobs remain unavailable and rendering stays inline.

## 7. Approval gate

Phase 6 is complete: measurement, grading, persistence, re-validation, the UI panel, honest
degradation and the playback fix.
**All six phases are now implemented; the pipeline runs from a project description to a measured,
playable MP4 without a GPU or a paid API.**
