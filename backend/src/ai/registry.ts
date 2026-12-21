/**
 * Adapter registry - the single place the application resolves AI capabilities.
 *
 * Swapping an engine (Ollama -> vLLM, pdf-parse -> another extractor) happens here only;
 * routes and services depend on the interfaces in @promoai/shared.
 *
 * Phase 2 status: document extraction, GitHub analysis and project understanding are real.
 * Phase 3 status: script and storyboard generation are real.
 * Phase 4 status: voice narration is real (Piper); presenter generation is GPU-gated.
 * Phase 5 status: FFmpeg storyboard composition is real; generative AI video is not.
 */

import type { AIServiceRegistry } from '@promoai/shared';
import { getEnv } from '../config/env.js';
import { getLlmClient } from './adapters/ollama.client.js';
import { ComposingVideoGenerator } from './adapters/placeholders.js';
import {
  OllamaProjectUnderstanding,
  RealDocumentAnalyzer,
  RealGitHubAnalyzer,
} from './adapters/project-understanding.js';
import { OllamaMarketingScriptGenerator } from './adapters/script-generator.js';
import { OllamaStoryboardGenerator } from './adapters/storyboard-generator.js';
import { PiperVoiceGenerator } from './adapters/voice-generator.js';
import { GpuAwareAvatarGenerator } from './adapters/avatar-generator.js';
import { CpuPresenterGenerator } from './adapters/presenter-cpu.js';

let registry: AIServiceRegistry | null = null;

/**
 * Pick the presenter engine.
 *
 * An explicitly configured remote CUDA host wins, because that is the only path to true
 * lip-sync. Otherwise the CPU engine runs: it needs nothing but FFmpeg, so presenter output is
 * available on this machine instead of being permanently dark. Both report honestly what they
 * can and cannot do.
 */
function presenterGenerator() {
  return getEnv().REMOTE_GPU_BASE_URL ? new GpuAwareAvatarGenerator() : new CpuPresenterGenerator();
}

export function getAIServices(): AIServiceRegistry {
  if (registry) return registry;
  getEnv(); // fail fast on invalid configuration
  const projectUnderstanding = new OllamaProjectUnderstanding(getLlmClient());
  registry = {
    documentAnalyzer: new RealDocumentAnalyzer(projectUnderstanding),
    githubAnalyzer: new RealGitHubAnalyzer(),
    projectUnderstanding,
    marketingScriptGenerator: new OllamaMarketingScriptGenerator(getLlmClient()),
    storyboardGenerator: new OllamaStoryboardGenerator(getLlmClient()),
    avatarGenerator: presenterGenerator(),
    voiceGenerator: new PiperVoiceGenerator(),
    videoGenerator: new ComposingVideoGenerator(),
  };
  return registry;
}

/** Exposed for tests and for future dependency injection. */
export function setAIServices(next: AIServiceRegistry | null): void {
  registry = next;
}

export { getLlmClient };
