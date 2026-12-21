# Phase 5 Completion Report — Video Rendering

**Status: COMPLETE for composition.** Approved storyboards render to real, verified MP4 files on
the CPU, with cross-faded scene transitions and burned-in dialogue subtitles. Generative AI video
(Wan/HunyuanVideo/LTX) remains unavailable without a CUDA GPU, and the application reports that
distinction explicitly.

Date: 2026-12-20 · Windows 11 · Node 26.13.1 · FFmpeg N-129398 · PostgreSQL 16.16

---

## 1. What "rendering" means in this build

Two capabilities that are easy to conflate, kept deliberately separate:

| Capability | Status | Provider |
|---|---|---|
| **Composition** — storyboard + narration → MP4 | ✅ real, CPU-only | `ffmpeg-compositor` |
| **Generation** — diffusion video models | ❌ unavailable (no CUDA GPU) | none |

The rendered output is a deterministic FFmpeg composition: each storyboard scene becomes a
generated gradient title card with its on-screen text, the scenes are joined with cross-fades and
the dialogue is burned in as subtitles, then the whole thing is muxed against the measured
narration. It is **not** AI-generated footage, and the API, the UI and the database all label it as
such. Nothing is misrepresented as generative.

## 2. Deliverables

| Requirement | Status | Evidence |
|---|---|---|
| Scene rendering with text | ✅ | `services/video-render.service.ts`, `drawtext` + `gradients` filters |
| **Scene transitions** | ✅ | `planXfadeChain`, `xfade` per boundary, style taken from each scene's transition note; `POST .../videos` accepts `transitionSeconds` (0–3, default 0.5) |
| **Burned-in subtitles** | ✅ | `planSubtitleCues` → `cuesToSrt` (`@promoai/shared`) → `subtitles` filter (libass) |
| Narration muxing | ✅ | AAC 192k, `apad` + `-shortest` |
| Aspect ratio support | ✅ | 16:9, 9:16, 1:1, 4:5 via `ASPECT_RATIO_DIMENSIONS` |
| Measured output verification | ✅ | ffprobe reads back duration/size after writing |
| Approval gate | ✅ | refuses to render an unapproved storyboard |
| Concurrent-render guard | ✅ | refuses a second active job per project |
| Job + video persistence | ✅ | `VideoJob` for every attempt; `GeneratedVideo` only on success |
| Failure honesty | ✅ | ffmpeg stderr recorded, job marked `FAILED`, no file row created |
| Subtitle failure honesty | ✅ | subtitles are retried without, recorded as `unavailable`, and surfaced as a warning |
| Video streaming | ✅ | `GET .../videos/:id/file` with range support |
| Frontend playback + download | ✅ | `render-panel.tsx` with `<video>`, download link and a transition selector |
| Capability reporting | ✅ | `ffmpeg-compositor`, detail states composition vs generation |

## 3. Verified runs (live)

Rendered through `renderStoryboard` with a throwaway harness on 2026-12-20 (3 scenes × 3 s, no
narration so the audio path could not mask picture problems):

| Run | Result |
|---|---|
| 16:9, 0.5 s cross-fades | ✅ **1920×1080, 8.00 s, 1 289 010 bytes**, `subtitles: burned`, no warnings |
| 16:9, hard cuts (`transitionSeconds: 0`) | ✅ **8.87 s** (9 s − 2 × 2 frames), 619 458 bytes |
| 9:16, 0.5 s cross-fades | ✅ **1080×1920, 8.00 s**, 744 448 bytes, `subtitles: burned` |
| 16:9, `burnSubtitles: false` | ✅ **8.00 s**, 777 745 bytes, `subtitles: disabled` |
| Independent ffprobe of the 16:9 file | ✅ `h264` 1920×1080, `nb_frames 240`, duration 8.000000 |
| Work directory after every run | ✅ empty — clips and the generated SRT are cleaned up |

Transition and subtitle evidence, measured rather than assumed:

| Check | Result |
|---|---|
| Frame-to-frame delta across the cross-fade (2.4–3.3 s) | ✅ 14 consecutive frames elevated (YAVG 1.0–3.4) — a real gradual blend |
| Same window on the hard-cut render | ✅ flat (YAVG ≈ 0.05) with two spikes (4.3 and 6.9) — a real cut |
| Bottom strip, subtitles on (t = 1.1 s and t = 6.5 s) | ✅ `YMAX=255` — pure-white caption text is present |
| Bottom strip, `burnSubtitles: false` | ✅ `YMAX` ≤ 250 (mostly 231–239) — no caption text |
| Duration arithmetic | ✅ 3 scenes × 3 s minus 2 × 0.5 s = 8.00 s exactly |

Gate, guard and streaming behaviour were verified against the live API in the previous pass
(approval refusal `400 "Approve the storyboard before rendering a video."`, concurrent-render
refusal, range-served video). They were **not** re-run this pass: the local PostgreSQL cluster was
stopped, so only the renderer was exercised directly. Their code is unchanged.

## 4. Static verification

| Check | Result |
|---|---|
| `tsc --noEmit` (shared, database, backend, frontend) | ✅ clean |
| `vitest run` backend | ✅ **84/84 passing** (up from 68) |
| New Phase 5 tests | ✅ transition mapping, chain offsets/total duration, fade clamping, two-frame floor, cue timing, SRT format, path escaping, join-arg shape (15 new) |

## 5. Bugs found and fixed during verification

**Wrong storyboard selected when several have version 1** (previous pass). The renderer ordered
storyboards by `version` alone, and because each *script* numbers its storyboards from 1, a project
with two approved scripts could return the unapproved one — producing
`400 "Approve the storyboard before rendering a video."` for a storyboard the user had just
approved. Fixed by preferring the approved storyboard, then falling back to the newest by
`createdAt`.

**A one-frame cross-fade silently truncated the video** (this pass). `xfade` with
`duration = 1/fps` made FFmpeg drop every frame after the transition: the 8.93 s cut variant wrote
a **3.07 s** file with no error and a valid-looking probe. Reproduced standalone with three
identical 3 s clips, then confirmed that two frames works (8.90 s). Fixed by flooring every
transition at two frames; a "hard cut" is now a two-frame blend, and a regression test pins it.
Typechecking could never have caught this — only the live duration measurement did.

## 6. Known limitations

- **No generative footage.** Scene visuals are generated gradient cards with typography, not
  filmed or synthesised footage. A CUDA GPU with ComfyUI would be required to change that.
- **Transition *style* is guessed from prose.** The model writes notes like "wipe left"; those are
  keyword-mapped onto real `xfade` transitions with `fade` as the fallback. An unrecognised note
  falls back rather than failing.
- **Cross-fades shorten the timeline.** Each boundary removes one transition length (8.93 s →
  8.00 s with two 0.5 s fades), so scene durations and narration drift slightly further apart.
- **The subtitle-failure path is reasoned, not observed.** libass worked on this FFmpeg build, so
  the "retry without subtitles, report `unavailable`" branch has not been exercised live.
- **Dialogue appears once.** When subtitles burn in, the per-scene dialogue caption is skipped to
  avoid double text on screen; the scene number and on-screen text remain.
- **Synchronous rendering.** A render blocks the request (~5–15 s for short promos; longer for
  many scenes, since every scene and the join are encoded). BullMQ would be needed for background
  rendering.
- **Silent video is possible.** Rendering without narration is allowed and produces a valid but
  audio-free MP4, with a warning.
- **Narration/video length mismatch is reported, not corrected.** The 3B model's scene durations
  often do not match the spoken audio; the render warns rather than stretching scenes.

## 7. Approval gate

Phase 5 is complete: composition, transitions, subtitles, verification and reporting.
**Phase 6 (quality validation and polish) supersedes the "verification" claim above: it re-measures
every finished file rather than trusting the encoder — see [PHASE_6_REPORT.md](../phase-6/PHASE_6_REPORT.md).**
