"""Hardware detection for the AI engine.

Reports what actually exists on this machine instead of assuming a GPU is present.
Nothing here loads a model or initialises a CUDA context.
"""

from __future__ import annotations

import shutil
import subprocess
from typing import Any

import psutil


def _detect_cuda() -> dict[str, Any]:
    """Detect an NVIDIA GPU via nvidia-smi. Absent binary => no CUDA."""
    if not shutil.which("nvidia-smi"):
        return {"available": False, "reason": "nvidia-smi not found on PATH"}
    try:
        completed = subprocess.run(
            [
                "nvidia-smi",
                "--query-gpu=name,memory.total,driver_version",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True,
            text=True,
            timeout=5,
            check=True,
        )
        line = completed.stdout.strip().splitlines()[0]
        name, memory_mb, driver = (part.strip() for part in line.split(","))
        return {
            "available": True,
            "device": name,
            "vramGb": round(int(memory_mb) / 1024, 1),
            "driver": driver,
        }
    except Exception as exc:  # noqa: BLE001
        return {"available": False, "reason": f"nvidia-smi failed: {exc}"}


def describe_hardware() -> dict[str, Any]:
    memory = psutil.virtual_memory()
    return {
        "cpu": {
            "logicalCores": psutil.cpu_count(logical=True),
            "physicalCores": psutil.cpu_count(logical=False),
        },
        "memory": {
            "totalGb": round(memory.total / 1024**3, 1),
            "availableGb": round(memory.available / 1024**3, 1),
        },
        "cuda": _detect_cuda(),
        "ffmpeg": shutil.which("ffmpeg"),
        "ffprobe": shutil.which("ffprobe"),
    }
