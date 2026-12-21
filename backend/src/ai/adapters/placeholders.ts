/**
 * Remaining placeholder adapters.
 *
 * These implement the shared AI contracts so the rest of the application can be wired and
 * tested now, but every GENERATIVE method returns `not_configured` with an honest reason and
 * remedy. They contain no fabricated output and no simulated progress (Global Rules 9-11).
 *
 * Phase 2 replaced the document, GitHub and project-understanding placeholders; Phase 3 the
 * script and storyboard placeholders; Phase 4 the voice placeholder (Piper) and the avatar
 * placeholder (hardware-gated). Phase 5 replaced the video placeholder with a real FFmpeg
 * compositor (`ComposingVideoGenerator`) while generative video remains honestly unavailable.
 */

import type {
  AIAdapter,
  AdapterHealth,
  GenerationContext,
  GenerationResult,
  VideoGenerationProgress,
  VideoGenerationRequest,
  VideoGenerator,
} from '@promoai/shared';
import { getEnv } from '../../config/env.js';
import { notConfigured } from './helpers.js';

abstract class NotConfiguredAdapter implements AIAdapter {
  abstract readonly kind: string;
  abstract readonly provider: string;
  protected abstract readonly reason: string;
  protected abstract readonly remedy: string;

  async health(): Promise<AdapterHealth> {
    return {
      provider: this.provider,
      configured: false,
      reachable: false,
      detail: `${this.reason} ${this.remedy}`,
    };
  }

  protected unavailable<T>(): GenerationResult<T> {
    return notConfigured<T>({ provider: this.provider, reason: this.reason, remedy: this.remedy });
  }
}

/** Phase 5. */
export class PlaceholderVideoGenerator extends NotConfiguredAdapter implements VideoGenerator {
  readonly kind = 'video-generator';
  readonly provider = 'placeholder';
  protected readonly reason = 'Video generation is not implemented yet.';
  protected readonly remedy = 'Phase 5 adds the ComfyUI-backed video service.';

  async submit(_request: VideoGenerationRequest): Promise<GenerationResult<never>> {
    return this.unavailable();
  }
  async poll(_jobId: string): Promise<GenerationResult<VideoGenerationProgress>> {
    return this.unavailable();
  }
  async cancel(_jobId: string): Promise<GenerationResult<{ cancelled: boolean }>> {
    return this.unavailable();
  }
  async fetchOutput(_jobId: string): Promise<GenerationResult<never>> {
    return this.unavailable();
  }
}

/**
 * Video adapter (Phase 5).
 *
 * Two distinct capabilities are reported here, and they must never be conflated:
 *
 * - **Composition** (available): FFmpeg assembles an approved storyboard and its narration into
 *   a real MP4. This is the `ffmpeg-compositor` renderer used by `POST /projects/:id/videos`.
 * - **Generation** (unavailable): AI video models (Wan/HunyuanVideo/LTX via ComfyUI) need a CUDA
 *   GPU. This adapter does not submit those workflows, so `submit()` stays `not_configured`.
 */
export class ComposingVideoGenerator extends NotConfiguredAdapter implements VideoGenerator {
  readonly kind = 'video-generator';
  readonly provider = 'ffmpeg-compositor';
  protected readonly reason =
    'AI video generation (Wan/HunyuanVideo/LTX) is not implemented; no generative video model is configured.';
  protected readonly remedy =
    'Storyboard composition with FFmpeg is available via POST /api/v1/projects/:id/videos. ' +
    'Generative video needs a CUDA GPU with ComfyUI, set through COMFYUI_BASE_URL.';

  override async health(): Promise<AdapterHealth> {
    const env = getEnv();
    const generativeEndpoint = env.COMFYUI_BASE_URL ?? env.REMOTE_GPU_BASE_URL;

    if (generativeEndpoint) {
      return {
        provider: this.provider,
        configured: true,
        reachable: false,
        detail:
          'A generative video endpoint is configured, but this adapter does not submit workflows. ' +
          'Storyboard composition with FFmpeg is available regardless.',
        endpoint: generativeEndpoint,
      };
    }

    return {
      provider: this.provider,
      // Composition is real and CPU-only, so the pipeline is available even though
      // generative models are not.
      configured: true,
      reachable: true,
      detail:
        'FFmpeg composition is available: approved storyboards render to MP4 on the CPU. ' +
        'Generative AI video (Wan/Hunyuan/LTX) is unavailable without a CUDA GPU and ComfyUI.',
    };
  }

  async submit(_request: VideoGenerationRequest): Promise<GenerationResult<never>> {
    return this.unavailable();
  }

  async poll(_jobId: string): Promise<GenerationResult<VideoGenerationProgress>> {
    return this.unavailable();
  }

  async cancel(_jobId: string): Promise<GenerationResult<{ cancelled: boolean }>> {
    return this.unavailable();
  }

  async fetchOutput(_jobId: string): Promise<GenerationResult<never>> {
    return this.unavailable();
  }
}

export type { GenerationContext };
