/**
 * LLM-backed storyboard generation (Phase 3).
 *
 * Breaks an approved-in-progress marketing script into scene plans: dialogue, camera framing,
 * background, on-screen text, transitions and voice-over instructions. Scene numbering and the
 * duration total are computed here rather than trusted from the model, so the timeline always
 * adds up to what is actually rendered in the UI.
 */

import {
  storyboardDraftSchema,
  type AdapterHealth,
  type BusinessScript,
  type GenerationResult,
  type ScenePlan,
  type ScriptConfig,
  type StoryboardGenerator,
} from '@promoai/shared';
import { getEnv } from '../../config/env.js';
import { getLlmClient, type OllamaClient } from './ollama.client.js';
import { completed, failed, notConfigured } from './helpers.js';
import { extractJsonObject } from './project-understanding.js';
import { countWords } from './script-generator.js';

const SYSTEM_PROMPT = [
  'You are a video director who turns a spoken promotional script into a shot-by-shot',
  'storyboard for a talking-head presenter video with supporting visuals.',
  '',
  'Rules you must follow:',
  '1. Split the script into scenes that together cover ALL of the dialogue. Do not paraphrase',
  '   it away, do not add lines the script does not contain, and do not drop the call to action.',
  '2. Scene durations must add up to the requested total duration.',
  '3. "dialogue" is the exact words spoken in that scene, copied from the script.',
  '4. "cameraFraming" describes the shot (e.g. "medium close-up, presenter centred").',
  '5. "onScreenText" is short overlay copy, no more than 8 words. Use "" when no text shows.',
  '6. "voiceOverInstructions" describes delivery (pace, emphasis, pause moments).',
  '7. Reply with a single JSON object and no prose, no markdown fences.',
].join('\n');

const OUTPUT_SHAPE = `{
  "title": string,
  "scenes": [
    {
      "durationSeconds": number,
      "dialogue": string,
      "cameraFraming": string,
      "background": string,
      "visualInstructions": string,
      "animationInstructions": string,
      "onScreenText": string,
      "transition": string,
      "voiceOverInstructions": string
    }
  ]
}`;

/** Words the model may reasonably lose or add relative to the script. */
const DIALOGUE_COVERAGE_WARN = 0.8;

export class OllamaStoryboardGenerator implements StoryboardGenerator {
  readonly kind = 'storyboard-generator';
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
        ? `Storyboards are written by ${llmHealth.currentModel} via Ollama`
        : llmHealth.detail,
    };
  }

  async generate(input: {
    script: BusinessScript;
    config: ScriptConfig;
    context?: { requestId?: string; userId?: string; projectId?: string };
  }): Promise<GenerationResult<ScenePlan[]>> {
    const env = getEnv();
    const startedAt = Date.now();

    if (env.LLM_PROVIDER === 'none') {
      return notConfigured<ScenePlan[]>({
        provider: this.provider,
        reason: 'LLM_PROVIDER=none disables text generation.',
        remedy: 'Set LLM_PROVIDER=ollama and start Ollama.',
        startedAt,
      });
    }

    const prompt = [
      'Turn this script into a storyboard.',
      '',
      `# Total duration\n${input.config.durationSeconds} seconds`,
      `# Aspect ratio\n${input.config.aspectRatio}`,
      `# Style\n${input.config.style}`,
      input.config.presenterAppearance ? `# Presenter\n${input.config.presenterAppearance}` : '',
      '',
      `# Script title\n${input.script.title}`,
      `# Script\n${input.script.fullText}`,
      '',
      'Respond with ONE JSON object in exactly this shape:',
      OUTPUT_SHAPE,
    ]
      .filter(Boolean)
      .join('\n');

    const outcome = await this.llm.complete(prompt, {
      system: SYSTEM_PROMPT,
      format: 'json',
      temperature: 0.4,
    });

    if (!outcome.ok) {
      if (outcome.notConfigured) {
        return notConfigured<ScenePlan[]>({
          provider: this.provider,
          reason: outcome.error ?? 'The LLM endpoint is not configured.',
          remedy: 'Install Ollama, run `ollama pull <model>`, and check /health/full.',
          startedAt,
        });
      }
      return failed<ScenePlan[]>(this.provider, outcome.error ?? 'LLM request failed', startedAt);
    }

    const json = extractJsonObject(outcome.text ?? '');
    if (!json) {
      return failed<ScenePlan[]>(
        this.provider,
        'The model did not return a JSON object. Nothing was saved.',
        startedAt,
      );
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(json);
    } catch (error) {
      return failed<ScenePlan[]>(
        this.provider,
        `The model returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`,
        startedAt,
      );
    }

    const validated = storyboardDraftSchema.safeParse(parsedJson);
    if (!validated.success) {
      const issues = validated.error.issues
        .slice(0, 5)
        .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
        .join('; ');
      return failed<ScenePlan[]>(
        this.provider,
        `The model's JSON did not match the storyboard schema (${issues}). Nothing was saved.`,
        startedAt,
      );
    }

    // Number scenes in order; the model's own numbering is not trusted.
    const scenes: ScenePlan[] = validated.data.scenes.map((scene, index) => ({
      ...scene,
      sceneNumber: index + 1,
    }));

    const total = scenes.reduce((sum, scene) => sum + scene.durationSeconds, 0);
    const warnings: string[] = [];

    const drift = Math.abs(total - input.config.durationSeconds);
    if (drift > Math.max(2, input.config.durationSeconds * 0.15)) {
      warnings.push(
        `Scene durations total ${Math.round(total)}s against the ${input.config.durationSeconds}s requested.`,
      );
    }

    // The storyboard must actually carry the script the user approved.
    const scriptWords = countWords(input.script.fullText);
    const dialogueWords = countWords(scenes.map((scene) => scene.dialogue).join(' '));
    if (scriptWords > 0 && dialogueWords / scriptWords < DIALOGUE_COVERAGE_WARN) {
      warnings.push(
        `The scenes carry ${dialogueWords} of the script's ${scriptWords} words; some dialogue was not placed.`,
      );
    }

    return completed<ScenePlan[]>(this.provider, scenes, startedAt, {
      model: outcome.model ?? env.LLM_MODEL,
      ...(warnings.length > 0 ? { warnings } : {}),
    });
  }
}
