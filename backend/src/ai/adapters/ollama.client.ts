/**
 * Ollama-compatible LLM client.
 *
 * Phase 1 responsibility: prove the endpoint is real (health + model listing + a genuine
 * completion call). Phase 2/3 build the analysis and scripting prompts on top of `complete()`.
 *
 * If the endpoint is down or the model is missing, every method returns a non-success
 * status. It never returns invented text.
 */

import type { AdapterHealth } from '@promoai/shared';
import { getEnv } from '../../config/env.js';
import { fetchWithTimeout } from './helpers.js';

export interface LlmCompletionOutcome {
  ok: boolean;
  text?: string;
  model?: string;
  totalDurationMs?: number;
  error?: string;
  /** True when the failure is "not configured/installed" rather than a runtime error. */
  notConfigured?: boolean;
}

export class OllamaClient {
  readonly provider = 'ollama';

  private get baseUrl(): string {
    return getEnv().LLM_BASE_URL.replace(/\/$/, '');
  }

  private get model(): string {
    return getEnv().LLM_MODEL;
  }

  async listModels(): Promise<{ ok: boolean; models: string[]; error?: string }> {
    const result = await fetchWithTimeout(`${this.baseUrl}/api/tags`, { timeoutMs: 5000 });
    if (!result.ok) return { ok: false, models: [], error: result.error };
    if (!result.response.ok) {
      return { ok: false, models: [], error: `HTTP ${result.response.status}` };
    }
    try {
      const payload = (await result.response.json()) as { models?: Array<{ name?: string }> };
      const models = (payload.models ?? [])
        .map((entry) => entry.name)
        .filter((name): name is string => typeof name === 'string');
      return { ok: true, models };
    } catch (error) {
      return { ok: false, models: [], error: error instanceof Error ? error.message : 'invalid JSON' };
    }
  }

  async health(): Promise<AdapterHealth> {
    const env = getEnv();
    if (env.LLM_PROVIDER === 'none') {
      return {
        provider: this.provider,
        configured: false,
        reachable: false,
        detail: 'LLM_PROVIDER=none disables all text generation',
      };
    }
    const listing = await this.listModels();
    if (!listing.ok) {
      return {
        provider: this.provider,
        configured: true,
        reachable: false,
        detail: `Cannot reach ${this.baseUrl}: ${listing.error}`,
        endpoint: this.baseUrl,
      };
    }
    const installed = listing.models.includes(this.model);
    return {
      provider: this.provider,
      configured: true,
      reachable: true,
      detail: installed
        ? `Model ${this.model} is installed`
        : `Model ${this.model} is not installed (ollama pull ${this.model})`,
      availableModels: listing.models,
      currentModel: this.model,
      endpoint: this.baseUrl,
    };
  }

  /**
   * Single-turn completion.
   * @param options.format 'json' asks the backend for schema-constrained JSON output.
   */
  async complete(
    prompt: string,
    options: { system?: string; format?: 'json'; temperature?: number; model?: string } = {},
  ): Promise<LlmCompletionOutcome> {
    const env = getEnv();
    const startedAt = Date.now();

    if (env.LLM_PROVIDER === 'none') {
      return { ok: false, notConfigured: true, error: 'LLM_PROVIDER=none' };
    }

    const model = options.model ?? this.model;
    const listing = await this.listModels();
    if (!listing.ok) {
      return { ok: false, notConfigured: true, error: `LLM endpoint unreachable: ${listing.error}` };
    }
    if (!listing.models.includes(model)) {
      return {
        ok: false,
        notConfigured: true,
        error: `Model "${model}" is not installed. Available: ${listing.models.join(', ') || '(none)'}. Run: ollama pull ${model}`,
      };
    }

    const body: Record<string, unknown> = {
      model,
      prompt,
      stream: false,
      options: { temperature: options.temperature ?? 0.4 },
    };
    if (options.system) body.system = options.system;
    if (options.format) body.format = options.format;

    const result = await fetchWithTimeout(`${this.baseUrl}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      timeoutMs: env.LLM_TIMEOUT_MS,
    });

    if (!result.ok) return { ok: false, error: result.error };
    if (!result.response.ok) {
      const text = await result.response.text().catch(() => '');
      return { ok: false, error: `Ollama responded HTTP ${result.response.status}: ${text.slice(0, 200)}` };
    }

    try {
      const payload = (await result.response.json()) as { response?: string; total_duration?: number };
      const text = payload.response ?? '';
      if (text.trim().length === 0) return { ok: false, model, error: 'Model returned an empty response' };
      return {
        ok: true,
        text,
        model,
        totalDurationMs: payload.total_duration ? Math.round(payload.total_duration / 1e6) : Date.now() - startedAt,
      };
    } catch (error) {
      return { ok: false, model, error: error instanceof Error ? error.message : 'invalid JSON from Ollama' };
    }
  }
}

let singleton: OllamaClient | null = null;

export function getLlmClient(): OllamaClient {
  singleton ??= new OllamaClient();
  return singleton;
}
