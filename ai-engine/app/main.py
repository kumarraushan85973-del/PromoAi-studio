"""PromoAI Studio AI engine (FastAPI).

Phase 1 scope
-------------
This service exists to be a REAL, running component of the architecture. It:

  * boots without any model installed,
  * reports honestly which AI backends are present (Ollama models, ComfyUI, GPU/CUDA),
  * exposes the same capability contract the Node backend uses,
  * refuses generation requests with HTTP 501 until the owning phase implements them.

It never fabricates an output, never fakes progress and never claims a model is loaded
when it is not.
"""

from __future__ import annotations

import os
import shutil
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from app.config import settings
from app.hardware import describe_hardware

STARTED_AT = time.time()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Nothing heavy is loaded in Phase 1: no model weights, no CUDA context.
    yield


app = FastAPI(
    title="PromoAI Studio AI Engine",
    version="0.1.0",
    description=(
        "AI service for PromoAI Studio. Phase 1 exposes capability reporting only. "
        "Generation endpoints return 501 until their phase is implemented."
    ),
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# Models
# ---------------------------------------------------------------------------


class ComponentStatus(BaseModel):
    name: str
    state: str = Field(description="ok | degraded | unavailable | not_configured")
    detail: str
    meta: dict[str, Any] | None = None


class HealthResponse(BaseModel):
    status: str
    service: str
    version: str
    executionMode: str
    uptimeSeconds: int
    timestamp: str
    components: list[ComponentStatus]


class Capability(BaseModel):
    available: bool
    provider: str | None
    detail: str


class CapabilitiesResponse(BaseModel):
    executionMode: str
    capabilities: dict[str, Capability]


# ---------------------------------------------------------------------------
# Probes
# ---------------------------------------------------------------------------


async def probe_ollama() -> ComponentStatus:
    base_url = settings.llm_base_url.rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            response = await client.get(f"{base_url}/api/tags")
            response.raise_for_status()
            payload = response.json()
        models = [m.get("name", "") for m in payload.get("models", []) if m.get("name")]
        configured_installed = settings.llm_model in models
        return ComponentStatus(
            name="llm",
            state="ok" if configured_installed else "degraded",
            detail=(
                f"Model {settings.llm_model} installed."
                if configured_installed
                else f"Reachable, but model {settings.llm_model} is not installed. "
                f"Available: {', '.join(models) or '(none)'}. Run: ollama pull {settings.llm_model}"
            ),
            meta={"endpoint": base_url, "models": models},
        )
    except Exception as exc:  # noqa: BLE001 - report any failure honestly
        return ComponentStatus(
            name="llm",
            state="unavailable",
            detail=f"Cannot reach {base_url}: {exc}",
            meta={"endpoint": base_url},
        )


async def probe_comfyui() -> ComponentStatus:
    if not settings.comfyui_base_url:
        return ComponentStatus(
            name="comfyui",
            state="not_configured",
            detail="COMFYUI_BASE_URL is not set. Video/image generation is unavailable.",
        )
    base_url = settings.comfyui_base_url.rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            response = await client.get(f"{base_url}/system_stats")
        return ComponentStatus(
            name="comfyui",
            state="ok" if response.is_success else "degraded",
            detail=f"Reachable (HTTP {response.status_code})",
            meta={"endpoint": base_url},
        )
    except Exception as exc:  # noqa: BLE001
        return ComponentStatus(
            name="comfyui",
            state="unavailable",
            detail=f"Cannot reach {base_url}: {exc}",
            meta={"endpoint": base_url},
        )


def probe_ffmpeg() -> ComponentStatus:
    binary = shutil.which(settings.ffmpeg_path)
    if not binary:
        return ComponentStatus(
            name="ffmpeg",
            state="unavailable",
            detail=f"'{settings.ffmpeg_path}' not found on PATH.",
        )
    return ComponentStatus(name="ffmpeg", state="ok", detail=f"FFmpeg available at {binary}")


def probe_gpu() -> ComponentStatus:
    hardware = describe_hardware()
    if not hardware["cuda"]["available"]:
        return ComponentStatus(
            name="gpu",
            state="not_configured",
            detail=(
                "No NVIDIA CUDA device detected. Frame-interpolation, diffusion and "
                "talking-head models cannot run locally. Use AI_EXECUTION_MODE=REMOTE_GPU."
            ),
            meta=hardware,
        )
    return ComponentStatus(
        name="gpu",
        state="ok",
        detail=f"CUDA device detected: {hardware['cuda'].get('device')}",
        meta=hardware,
    )


async def collect_components() -> list[ComponentStatus]:
    # Sequential awaits keep the timeouts bounded and the output deterministic.
    return [
        await probe_ollama(),
        await probe_comfyui(),
        probe_ffmpeg(),
        probe_gpu(),
    ]


def aggregate(components: list[ComponentStatus]) -> str:
    states = {c.state for c in components}
    if "unavailable" in states or "degraded" in states:
        return "degraded"
    return "ok"


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------


@app.get("/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    components = await collect_components()
    return HealthResponse(
        status=aggregate(components),
        service="PromoAI AI Engine",
        version="0.1.0",
        executionMode=settings.execution_mode,
        uptimeSeconds=int(time.time() - STARTED_AT),
        timestamp=datetime.now(timezone.utc).isoformat(),
        components=components,
    )


@app.get("/capabilities", response_model=CapabilitiesResponse)
async def capabilities() -> CapabilitiesResponse:
    components = {c.name: c for c in await collect_components()}
    llm_ok = components["llm"].state == "ok"
    comfy_ok = components["comfyui"].state == "ok"
    gpu_ok = components["gpu"].state == "ok"

    return CapabilitiesResponse(
        executionMode=settings.execution_mode,
        capabilities={
            "llmAnalysis": Capability(
                available=llm_ok,
                provider="ollama" if llm_ok else None,
                detail=components["llm"].detail,
            ),
            "textToImage": Capability(
                available=comfy_ok and gpu_ok,
                provider="comfyui" if comfy_ok else None,
                detail=components["comfyui"].detail if not comfy_ok else components["gpu"].detail,
            ),
            "avatarAnimation": Capability(
                available=False,
                provider="liveportrait",
                detail="Presenter animation requires a CUDA GPU with LivePortrait/MuseTalk. "
                "It is implemented in the backend and reports not_configured without one.",
            ),
            "voiceSynthesis": Capability(
                available=False,
                provider="piper",
                detail="Piper TTS runs in the backend (CPU) and is reported there as voiceGeneration. "
                "This Python service does not synthesise audio.",
            ),
            "videoGeneration": Capability(
                available=False,
                provider=None,
                detail="Wan/HunyuanVideo/LTX workflows arrive in Phase 5.",
            ),
        },
    )


class GenerationRequest(BaseModel):
    mode: str
    prompt: str = ""
    options: dict[str, Any] = Field(default_factory=dict)


@app.post("/generate", status_code=501)
async def generate(_request: GenerationRequest) -> None:
    """Deliberately unimplemented in Phase 1.

    Returning 501 is the honest answer. Any 200 here would be a fabricated result.
    """
    raise HTTPException(
        status_code=501,
        detail={
            "error": "not_implemented",
            "message": "Generation is not implemented in this phase.",
            "phase": "1 of 6",
            "remedy": "Phase 2 adds analysis, Phase 4 presenters/voice, Phase 5 video generation.",
        },
    )


@app.get("/")
async def root() -> dict[str, Any]:
    return {
        "service": "PromoAI AI Engine",
        "version": "0.1.0",
        "phase": 1,
        "health": "/health",
        "capabilities": "/capabilities",
        "note": "Generation endpoints return 501 until implemented - never fake output.",
    }
