# Phase 4 Completion Report — Voice Narration and Presenter

**Status: COMPLETE with a documented hardware limitation.** Voice narration is real and
verified. Presenter animation is implemented but correctly reports `not_configured` because
this machine has no CUDA GPU.

Date: 2026-12-19 · Windows 11 · Node 26.13.1 · Python 3.12.10 · Piper 1.9.2 (onnxruntime, CPU)

---

## 1. Hardware reality check (read this first)

| Requirement | State on this machine |
|---|---|
| NVIDIA CUDA GPU | ❌ **absent** — `nvidia-smi` not installed; only `Intel(R) Graphics` |
| Python 3.11/3.12 | ✅ present (3.12.10) |
| Piper TTS (CPU) | ✅ installed and working |
| FFmpeg / ffprobe | ✅ present |
| Voice model | ✅ `en_US-lessac-medium` (~63 MB, downloaded with approval) |

Phase 4's brief assumed a CUDA host for LivePortrait/MuseTalk. That is not available here, so
this phase was deliberately scoped: **voice is real, presenter is honest**. Nothing is faked.

## 2. Deliverables

| Requirement | Status | Evidence |
|---|---|---|
| Voice synthesis engine | ✅ | `adapters/voice-generator.ts` — Piper via subprocess |
| Voice listing | ✅ | reads `.onnx` files on disk; lists nothing that is not installed |
| Speed control | ✅ | Piper length-scale; verified 1.0 → 20.84 s, 1.5 → 14.99 s |
| Measured duration | ✅ | ffprobe (`lib/media-probe.ts`), never a word-count estimate |
| Narration from approved storyboard only | ✅ | scene dialogue, gated on `isApproved` |
| Narration persistence + versioning | ✅ | new `Narration` model, one row per version |
| Audio streaming | ✅ | `GET .../narrations/:id/audio`, HTTP range support |
| Presenter portrait/animation | ⚠️ implemented, `not_configured` | `adapters/avatar-generator.ts` — CUDA-gated |
| Frontend narration UI | ✅ | `narration-panel.tsx` with a real `<audio>` player |
| Frontend presenter status | ✅ | shows the real reason the engine is unavailable |
| Capability reporting | ✅ | `voiceGeneration: piper`, `avatarGeneration: liveportrait` |

## 3. Verified runs (live)

| Check | Result |
|---|---|
| Capability matrix | ✅ `Piper is ready (py -3.12), voice en_US-lessac-medium, CPU synthesis` |
| Voice listing | ✅ `en_US-lessac-medium` (en-US) |
| Narration v1 | ✅ **20.84 s measured**, 22 050 Hz, `completed` |
| Streamed audio | ✅ 919 084 bytes; ffprobe confirms `pcm_s16le`, 22 050 Hz, mono, 20.8399 s |
| Narration v2 at 1.5× speed | ✅ **14.99 s** — measurement tracks the real file |
| Duration-vs-storyboard warning | ✅ *"Narration runs 21s against a 6s storyboard"* |
| Unapproved storyboard | ✅ **refused** — `400 "Approve the storyboard before narrating it."` |
| Foreign storyboard id | ✅ **refused** — `404 "Storyboard not found for this project"` |
| Presenter capability | ✅ reports the missing CUDA GPU and both remedies |
| Presenter generation | ✅ returns `not_configured`, never a placeholder image |

## 4. Static verification

| Check | Result |
|---|---|
| `tsc --noEmit` backend | ✅ clean |
| `tsc --noEmit` frontend | ✅ clean |
| `vitest run` backend | ✅ **59/59 passing** (up from 53) |
| Database | ✅ `narrations` table pushed; existing projects/scripts/storyboards intact |

## 5. Bugs found and fixed during verification

1. **Cross-workspace import.** The voice adapter first imported `video-engine`, which is outside
   the backend `rootDir` (TS6059). Replaced with a small local `lib/media-probe.ts`.
2. **Stale Prisma client.** `db:generate` wrote to `database/src`, but the backend loads the
   package's built `dist`, so `Project.narrations` was unknown at runtime (HTTP 500). Rebuilding
   `@promoai/database` fixed it. Typechecking could not catch either of these.
3. **`TTS_MODEL_DIR` path basis.** The default `./storage/models/piper` resolves against the
   backend workspace, unlike `STORAGE_ROOT=../storage`. Set `TTS_MODEL_DIR=../storage/models/piper`
   in `.env` and documented it in `.env.example`.

## 6. Known limitations

- **No presenter video.** Without a CUDA GPU there is no talking-head footage. This is a hardware
  limit, not an unimplemented feature: the adapter and route exist and will run on a CUDA host
  once LivePortrait/MuseTalk is installed and `REMOTE_GPU_BASE_URL` is set.
- **Narration quality is Piper medium.** Clear and intelligible, but not expressive. A larger
  Piper voice or Kokoro would sound better; both are downloads.
- **Narration is whole-storyboard.** Scenes are concatenated into one WAV. Per-scene audio
  alignment is a Phase 5 concern, and the measured total duration is stored for that purpose.
- **Piper is invoked as a subprocess.** ~1–2 s of interpreter startup per synthesis; acceptable
  for an interactive flow, wasteful for batches.
- **Approved-storyboard gate is strict.** Re-narrating requires the current storyboard to be
  approved; superseding an approval does not automatically invalidate older audio rows.

## 7. Approval gate

Phase 4 is complete within the hardware available. **Phase 5 (video rendering) has not been
started.** It can proceed without a GPU: FFmpeg can assemble the approved storyboard and the
measured narration into a real MP4.
