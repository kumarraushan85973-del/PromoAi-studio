"""Environment-driven configuration for the AI engine.

All external endpoints come from environment variables (Global Rule 12).
Sensible LOCAL defaults are provided; nothing is hard-coded to a paid service.
"""

from __future__ import annotations

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # LOCAL runs everything on this machine; REMOTE_GPU forwards heavy work elsewhere.
    execution_mode: str = "LOCAL"
    cors_origins: list[str] = ["http://localhost:3000"]

    # Ollama-compatible LLM endpoint
    llm_base_url: str = "http://127.0.0.1:11434"
    llm_model: str = "qwen2.5:3b"

    # ComfyUI endpoint. Empty string means "not configured" and is reported as such.
    comfyui_base_url: str = ""

    # Media tooling
    ffmpeg_path: str = "ffmpeg"
    ffprobe_path: str = "ffprobe"


settings = Settings()
