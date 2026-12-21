# AI Model Configuration — Phase 1

## Design rule

No AI engine is required for the application to run, and none is bundled. Every capability is
an adapter behind an interface in `shared/src/types/ai.ts`. An adapter that has no backend
returns `not_configured` with a reason and a remedy — it never returns invented output.

## Adapter map

| Interface | Phase 1 implementation | Real engine arrives |
|---|---|---|
| `DocumentAnalyzer` | placeholder | Phase 2 — PDF/DOCX/MD/TXT extraction |
| `GitHubAnalyzer` | placeholder (URL validation is real) | Phase 2 — GitHub REST API |
| `ProjectUnderstanding` | placeholder | Phase 2 — Ollama structured output |
| `MarketingScriptGenerator` | placeholder | Phase 3 |
| `StoryboardGenerator` | placeholder | Phase 3 |
| `AvatarGenerator` | placeholder | Phase 4 — LivePortrait / MuseTalk |
| `VoiceGenerator` | placeholder | Phase 4 — Kokoro / Piper TTS |
| `VideoGenerator` | placeholder | Phase 5 — ComfyUI workflows |

`OllamaClient` (`backend/src/ai/adapters/ollama.client.ts`) is **fully implemented and
verified working**: it lists models and performs real completions. Phase 2/3 will build the
prompts on top of `complete()`.

## LLM: Ollama (recommended, local, free)

```powershell
# Install
winget install Ollama.Ollama

# Pull a model appropriate for your hardware (this is a download — do it deliberately)
ollama pull qwen2.5:3b      # ~1.9 GB, comfortable on 16 GB RAM / CPU
ollama pull qwen2.5:7b      # ~4.7 GB, noticeably better structured output
```

Configure in `backend/.env`:

```ini
LLM_PROVIDER=ollama
LLM_BASE_URL=http://127.0.0.1:11434
LLM_MODEL=qwen2.5:3b
```

Verify:

```powershell
curl http://127.0.0.1:11434/api/tags
curl http://127.0.0.1:4000/health/full      # "llm" component should read "ok"
```

If the endpoint is reachable but the configured model is missing, health reports
**`degraded`** with `Run: ollama pull <model>` — it does not report healthy.

### Alternative: any OpenAI-compatible server

`LLM_PROVIDER=openai-compatible` is reserved for vLLM / llama.cpp / LM Studio endpoints. The
client targets the Ollama `/api/generate` shape; an OpenAI-compatible adapter will be added
alongside it in Phase 2 without touching call sites.

### Disabling text generation

```ini
LLM_PROVIDER=none
```
Every text capability then reports `not_configured`. The rest of the application is unaffected.

## Model size guidance for this hardware

Measured on the reference machine (Intel Core Ultra 5 225H, 14 cores, 15.2 GiB RAM, Intel iGPU,
no CUDA):

| Model | Params | Disk | Feasible locally | Expected quality |
|---|---|---|---|---|
| `qwen2.5:1.5b` | 1.5B | 0.99 GB | Yes, fast | Smoke tests, classification |
| `qwen2.5:3b` | 3.1B | 1.9 GB | Yes, ~3.6 s for a short reply | Adequate for short marketing copy; weak on long strict JSON |
| 7–8B instruct | 7–8B | 4.5–5 GB | Yes, slower | Recommended for Phase 3 script/storyboard JSON |
| 13B+ | 13B+ | 8 GB+ | Marginal | Not recommended on 16 GB with an IDE open |

Global Rule 8: this project never downloads weights automatically. Pulling a model is always
an explicit operator action.

## GPU-dependent engines (Phases 4–5)

These cannot run on the reference machine (no CUDA):

| Capability | Candidate engines | Local requirement |
|---|---|---|
| Portrait animation | LivePortrait | CUDA, ≥8 GB VRAM |
| Lip synchronisation | MuseTalk | CUDA, ≥8 GB VRAM |
| Text/image → video | Wan 2.2, HunyuanVideo 1.5, LTX-Video | CUDA, 12–24 GB VRAM |
| Image generation | SDXL / Flux via ComfyUI | CUDA, ≥8 GB VRAM |
| TTS | Kokoro, Piper | **CPU-capable** — usable here |
| Rendering | FFmpeg | **CPU** — verified working here |

Point the application at a GPU host:

```ini
AI_EXECUTION_MODE=REMOTE_GPU
COMFYUI_BASE_URL=http://gpu-host:8188
REMOTE_GPU_BASE_URL=http://gpu-host:9000
```

`GET /health/full` then reports `comfyui` / `remote-gpu` as `ok`, `degraded`, `unavailable` or
`not_configured` depending on what actually answers. Nothing is assumed.

## Why placeholders are not stubs that "return something"

A stub that returns plausible text would be indistinguishable from a working engine in the UI.
The placeholders return a typed `available: false` result, which forces every caller to handle
the unavailable branch. This is what makes "never simulate successful AI generation"
(Global Rule 9) enforceable in code rather than a matter of discipline.

## Verification commands

```powershell
# Backend view of all engines
curl http://127.0.0.1:4000/api/v1/system/capabilities

# AI engine's own view (including GPU detection)
curl http://127.0.0.1:8000/capabilities
curl http://127.0.0.1:8000/health

# Confirm generation refuses honestly
curl -X POST http://127.0.0.1:8000/generate -H "Content-Type: application/json" -d "{\"mode\":\"text-to-video\",\"prompt\":\"x\"}"
# -> HTTP 501 {"detail":{"error":"not_implemented","phase":"1 of 6",...}}
```
