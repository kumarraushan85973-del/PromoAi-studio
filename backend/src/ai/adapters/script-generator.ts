/**
 * LLM-backed marketing script generation (Phase 3).
 *
 * Turns a validated project understanding into a spoken promo script with a hook, body and
 * call to action. The model is constrained by prompt and validated by Zod; the derived
 * fields (`fullText`, `estimatedDurationSeconds`) are computed here, not taken from the model.
 *
 * If the LLM is missing, unreachable, or returns something that does not match the schema,
 * the result is `not_configured` or `failed` with the real reason. Nothing is invented.
 */

import {
  businessScriptDraftSchema,
  type AdapterHealth,
  type BusinessScript,
  type GenerationResult,
  type MarketingScriptGenerator,
  type ProjectUnderstandingReport,
  type ScriptConfig,
} from '@promoai/shared';
import { getEnv } from '../../config/env.js';
import { getLlmClient, type OllamaClient } from './ollama.client.js';
import { completed, failed, notConfigured } from './helpers.js';
import { extractJsonObject } from './project-understanding.js';

const SYSTEM_PROMPT = [
  'You are a senior marketing copywriter who writes short promotional videos that a presenter',
  'speaks to camera.',
  '',
  'Rules you must follow:',
  '1. Use ONLY the supplied project understanding. Never invent features, metrics, customers,',
  '   prices or awards.',
  '2. Respect the requested duration. Spoken English is about 2.5 words per second, so a',
  '   30-second script is roughly 75 words in total.',
  '3. Write for the ear, not the page: short sentences, no bullet points, no markdown, no',
  '   stage directions inside the dialogue.',
  '4. The hook must land in the first sentence. The call to action must name a concrete next step.',
  '5. Reply with a single JSON object and no prose, no markdown fences.',
].join('\n');

const OUTPUT_SHAPE = `{
  "title": string,
  "hook": string,
  "body": string,
  "callToAction": string
}`;

/** Spoken words per second, used to state an honest estimated duration. */
const WORDS_PER_SECOND = 2.5;

export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/**
 * Estimate spoken duration from the generated words. Returned alongside the script so the UI
 * can warn when the model overshot or undershot the requested length instead of pretending.
 */
export function estimateDurationSeconds(fullText: string): number {
  return Math.round((countWords(fullText) / WORDS_PER_SECOND) * 10) / 10;
}

function describeReport(report: ProjectUnderstandingReport): string {
  const features = report.features
    .slice(0, 8)
    .map((feature) => `- ${feature.name}: ${feature.description}`)
    .join('\n');
  const benefits = report.mainBenefits.slice(0, 6).map((benefit) => `- ${benefit}`).join('\n');

  return [
    `# Project summary\n${report.summary}`,
    `# Purpose\n${report.purpose}`,
    report.targetAudience.length > 0 ? `# Known audience\n${report.targetAudience.join(', ')}` : '',
    features ? `# Features\n${features}` : '',
    benefits ? `# Benefits\n${benefits}` : '',
    report.technologies.length > 0 ? `# Technologies\n${report.technologies.join(', ')}` : '',
    report.unverifiedClaims.length > 0
      ? `# Unverified claims (do NOT state these as fact)\n${report.unverifiedClaims.join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function describeConfig(config: ScriptConfig): string {
  return [
    `Duration: ${config.durationSeconds} seconds`,
    `Language: ${config.language}`,
    `Style: ${config.style}`,
    config.tone ? `Tone: ${config.tone}` : '',
    config.targetAudience ? `Audience: ${config.targetAudience}` : '',
    `Platform: ${config.platform}`,
    `Aspect ratio: ${config.aspectRatio}`,
    config.presenterGender !== 'any' ? `Presenter: ${config.presenterGender}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export class OllamaMarketingScriptGenerator implements MarketingScriptGenerator {
  readonly kind = 'marketing-script-generator';
  readonly provider = 'ollama';

  constructor(private readonly llm: OllamaClient = getLlmClient()) {}

  async health(): Promise<AdapterHealth> {
    const llmHealth = await this.llm.health();
    if (!llmHealth.configured || !llmHealth.reachable) return llmHealth;
    const installed = llmHealth.availableModels?.includes(llmHealth.currentModel ?? '') ?? false;
    return {
      ...llmHealth,
      provider: this.provider,
      configured: installed,
      reachable: true,
      detail: installed
        ? `Marketing scripts are written by ${llmHealth.currentModel} via Ollama`
        : llmHealth.detail,
    };
  }

  async generate(input: {
    report: ProjectUnderstandingReport;
    config: ScriptConfig;
    context?: { requestId?: string; userId?: string; projectId?: string };
  }): Promise<GenerationResult<BusinessScript>> {
    const env = getEnv();
    const startedAt = Date.now();

    if (env.LLM_PROVIDER === 'none') {
      return notConfigured<BusinessScript>({
        provider: this.provider,
        reason: 'LLM_PROVIDER=none disables text generation.',
        remedy: 'Set LLM_PROVIDER=ollama and start Ollama.',
        startedAt,
      });
    }

    const prompt = [
      'Write a promotional video script for the project below.',
      '',
      '# Script requirements',
      describeConfig(input.config),
      '',
      describeReport(input.report),
      '',
      'Respond with ONE JSON object in exactly this shape:',
      OUTPUT_SHAPE,
    ].join('\n');

    const outcome = await this.llm.complete(prompt, {
      system: SYSTEM_PROMPT,
      format: 'json',
      // Slightly warmer than analysis: copy should not read like a spec sheet.
      temperature: 0.6,
    });

    if (!outcome.ok) {
      if (outcome.notConfigured) {
        return notConfigured<BusinessScript>({
          provider: this.provider,
          reason: outcome.error ?? 'The LLM endpoint is not configured.',
          remedy: 'Install Ollama, run `ollama pull <model>`, and check /health/full.',
          startedAt,
        });
      }
      return failed<BusinessScript>(this.provider, outcome.error ?? 'LLM request failed', startedAt);
    }

    const json = extractJsonObject(outcome.text ?? '');
    if (!json) {
      return failed<BusinessScript>(
        this.provider,
        'The model did not return a JSON object. Nothing was saved.',
        startedAt,
      );
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(json);
    } catch (error) {
      return failed<BusinessScript>(
        this.provider,
        `The model returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
        startedAt,
      );
    }

    const validated = businessScriptDraftSchema.safeParse(parsedJson);
    if (!validated.success) {
      const issues = validated.error.issues
        .slice(0, 5)
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
        .join('; ');
      return failed<BusinessScript>(
        this.provider,
        `The model's JSON did not match the script schema (${issues}). Nothing was saved.`,
        startedAt,
      );
    }

    const draft = validated.data;
    const fullText = [draft.hook, draft.body, draft.callToAction]
      .map((part) => part.trim())
      .filter(Boolean)
      .join('\n\n');
    const estimatedDurationSeconds = estimateDurationSeconds(fullText);

    const warnings: string[] = [];
    const ratio = estimatedDurationSeconds / input.config.durationSeconds;
    if (ratio > 1.25) {
      warnings.push(
        `The script is about ${Math.round(estimatedDurationSeconds)}s long, over the ${input.config.durationSeconds}s requested. Trim it or accept a longer video.`,
      );
    } else if (ratio < 0.6) {
      warnings.push(
        `The script is only about ${Math.round(estimatedDurationSeconds)}s long, well under the ${input.config.durationSeconds}s requested.`,
      );
    }

    const script: BusinessScript = {
      ...draft,
      fullText,
      estimatedDurationSeconds,
      model: outcome.model ?? env.LLM_MODEL,
    };

    return completed<BusinessScript>(this.provider, script, startedAt, {
      model: script.model,
      ...(warnings.length > 0 ? { warnings } : {}),
    });
  }
}
