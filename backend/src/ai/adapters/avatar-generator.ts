/**
 * Presenter (avatar) generation adapter - Phase 4, honestly gated on hardware.
 *
 * Real presenter video needs a diffusion portrait model plus a lip-sync model
 * (LivePortrait / MuseTalk / Wav2Lip), all of which require CUDA. This machine has Intel
 * integrated graphics only, so the adapter must report `not_configured` with the precise
 * requirement rather than emitting a placeholder image or a fake talking head.
 *
 * If a CUDA host is configured later (`REMOTE_GPU_BASE_URL`), the adapter says so and points
 * at the engine - it still does not pretend to render, because the remote engine is unimplemented.
 */

import { spawn } from 'node:child_process';
import type {
  AdapterHealth,
  AvatarGenerator,
  AvatarSpec,
  GenerationResult,
} from '@promoai/shared';
import { getEnv } from '../../config/env.js';
import { notConfigured } from './helpers.js';

const REMEDY =
  'Presenter generation requires an NVIDIA CUDA GPU (LivePortrait or MuseTalk). ' +
  'Configure REMOTE_GPU_BASE_URL to a CUDA host, or run PromoAI Studio on a machine with an NVIDIA GPU.';

/** Ask nvidia-smi whether a usable CUDA device exists. Never throws. */
export function detectCuda(timeoutMs = 5000): Promise<{ available: boolean; detail: string }> {
  return new Promise((resolvePromise) => {
    let settled = false;
    const finish = (result: { available: boolean; detail: string }) => {
      if (settled) return;
      settled = true;
      resolvePromise(result);
    };

    let child;
    try {
      child = spawn(
        'nvidia-smi',
        ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader'],
        { windowsHide: true },
      );
    } catch {
      finish({ available: false, detail: 'nvidia-smi is not installed (no NVIDIA driver)' });
      return;
    }

    const timer = setTimeout(() => {
      child.kill();
      finish({ available: false, detail: 'nvidia-smi timed out' });
    }, timeoutMs);

    let stdout = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.on('error', () => {
      clearTimeout(timer);
      finish({ available: false, detail: 'nvidia-smi is not installed (no NVIDIA driver)' });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0 && stdout.trim()) {
        finish({ available: true, detail: `CUDA GPU detected: ${stdout.trim()}` });
      } else {
        finish({ available: false, detail: 'nvidia-smi reported no usable GPU' });
      }
    });
  });
}

export class GpuAwareAvatarGenerator implements AvatarGenerator {
  readonly kind = 'avatar-generator';
  readonly provider = 'liveportrait';

  async health(): Promise<AdapterHealth> {
    const env = getEnv();
    const cuda = await detectCuda();

    if (!cuda.available) {
      return {
        provider: this.provider,
        configured: false,
        reachable: false,
        detail: `Presenter animation is unavailable: ${cuda.detail}. ${REMEDY}`,
      };
    }

    if (env.REMOTE_GPU_BASE_URL) {
      return {
        provider: this.provider,
        configured: false,
        reachable: true,
        detail:
          `A CUDA GPU is present and REMOTE_GPU_BASE_URL is set, but the presenter engine ` +
          `(LivePortrait/MuseTalk) is not implemented yet.`,
        endpoint: env.REMOTE_GPU_BASE_URL,
      };
    }

    return {
      provider: this.provider,
      configured: false,
      reachable: true,
      detail:
        `A CUDA GPU is present (${cuda.detail}) but no presenter engine is installed. ` +
        `Install LivePortrait or MuseTalk and point REMOTE_GPU_BASE_URL at it.`,
    };
  }

  async generatePortrait(input: {
    spec: AvatarSpec;
    context?: { requestId?: string; userId?: string; projectId?: string };
  }): Promise<GenerationResult<{ imagePath: string; width: number; height: number }>> {
    const cuda = await detectCuda();
    return notConfigured({
      provider: this.provider,
      reason: cuda.available
        ? 'No presenter engine is installed to generate a portrait.'
        : `No CUDA GPU available (${cuda.detail}), which a portrait diffusion model requires.`,
      remedy: REMEDY,
    });
  }

  async animate(input: {
    portraitPath: string;
    audioPath: string;
    expression?: 'neutral' | 'smile' | 'serious';
    enableGesture?: boolean;
    context?: { requestId?: string; userId?: string; projectId?: string };
  }): Promise<
    GenerationResult<{
      videoPath: string;
      hasAudio: boolean;
      animatedScope: 'face' | 'upper_body' | 'full_body';
    }>
  > {
    const cuda = await detectCuda();
    return notConfigured({
      provider: this.provider,
      reason: cuda.available
        ? 'No lip-sync engine is installed to animate a presenter.'
        : `No CUDA GPU available (${cuda.detail}), which LivePortrait/MuseTalk require.`,
      remedy: REMEDY,
    });
  }
}
