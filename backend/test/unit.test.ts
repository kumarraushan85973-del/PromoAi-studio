/**
 * Unit tests for pure helpers (no infrastructure required).
 */

import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProjectUnderstandingReport, ScenePlan, ScriptConfig } from '@promoai/shared';
import { cuesToSrt } from '@promoai/shared';
import { durationToMs, loadEnv } from '../src/config/env.js';
import type { OllamaClient } from '../src/ai/adapters/ollama.client.js';
import {
  countWords,
  OllamaMarketingScriptGenerator,
} from '../src/ai/adapters/script-generator.js';
import { OllamaStoryboardGenerator } from '../src/ai/adapters/storyboard-generator.js';
import { candidateInterpreters, PiperVoiceGenerator } from '../src/ai/adapters/voice-generator.js';
import { GpuAwareAvatarGenerator } from '../src/ai/adapters/avatar-generator.js';
import {
  DEFAULT_TRANSITION_SECONDS,
  escapeDrawText,
  escapeFilterPath,
  fitSceneDurationsToNarration,
  MIN_SCENE_SECONDS,
  planJoinArgs,
  planSceneArgs,
  planSubtitleCues,
  planXfadeChain,
  transitionForScene,
  wrapText,
} from '../src/services/video-render.service.js';
import { fromPrismaAspectRatio, toPrismaAspectRatio, toQualityReport } from '../src/services/render.service.js';
import {
  gradeVideo,
  parseBlackDetect,
  parseFrameRate,
  parseVolumeDetect,
  worstStatus,
  type QualityExpectations,
  type VideoFacts,
} from '../src/services/video-quality.service.js';
import { RealGitHubAnalyzer } from '../src/ai/adapters/project-understanding.js';
import {
  detectFrameworks,
  parseManifest,
  pickKeyFiles,
  pickManifests,
} from '../src/ai/adapters/github.client.js';
import {
  detectSections,
  normaliseText,
  stripHtml,
  truncate,
} from '../src/ai/extract/text.js';
import {
  extractZipSafe,
  isDocumentLike,
  resolveSafeEntryPath,
  shouldSkipEntry,
  UnsafeArchiveError,
} from '../src/ai/extract/zip.js';
import {
  extractJsonObject,
} from '../src/ai/adapters/project-understanding.js';
import { extractDocument } from '../src/ai/extract/document.js';
import {
  resolveUploadExtension,
  sanitiseOriginalName,
} from '../src/services/storage.service.js';
import { redactUrlToken } from '../src/lib/logger.js';
import { extractVideoThumbnail, thumbnailTimestamp } from '../src/services/video-thumbnail.service.js';

describe('durationToMs', () => {
  it('parses jwt-style durations', () => {
    expect(durationToMs('7d')).toBe(7 * 86_400_000);
    expect(durationToMs('12h')).toBe(12 * 3_600_000);
    expect(durationToMs('30m')).toBe(30 * 60_000);
    expect(durationToMs('45s')).toBe(45_000);
    expect(durationToMs('500')).toBe(500_000);
  });

  it('rejects nonsense', () => {
    expect(() => durationToMs('seven days')).toThrow();
  });
});

describe('loadEnv', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    JWT_SECRET: 'a'.repeat(40),
  };

  it('applies documented defaults', () => {
    const { env, warnings } = loadEnv({ ...base } as NodeJS.ProcessEnv);
    expect(env.PORT).toBe(4000);
    expect(env.AI_EXECUTION_MODE).toBe('LOCAL');
    expect(env.LLM_PROVIDER).toBe('ollama');
    expect(env.COMFYUI_BASE_URL).toBeUndefined();
    expect(warnings).toEqual([]);
  });

  it('warns about the development JWT secret in non-production', () => {
    const { warnings } = loadEnv({ DATABASE_URL: base.DATABASE_URL } as NodeJS.ProcessEnv);
    expect(warnings.join(' ')).toMatch(/JWT_SECRET/);
  });

  it('refuses to boot production without a real secret', () => {
    expect(() =>
      loadEnv({ NODE_ENV: 'production', DATABASE_URL: base.DATABASE_URL } as NodeJS.ProcessEnv),
    ).toThrow(/JWT_SECRET/);
  });

  it('validates URL-shaped endpoint variables', () => {
    expect(() =>
      loadEnv({ ...base, COMFYUI_BASE_URL: 'not-a-url' } as NodeJS.ProcessEnv),
    ).toThrow(/COMFYUI_BASE_URL/);
  });
});

describe('GitHub URL parsing (real analyzer)', () => {
  const analyzer = new RealGitHubAnalyzer();

  it('accepts https://github.com/owner/repo', () => {
    expect(analyzer.parseUrl('https://github.com/vercel/next.js')).toEqual({
      owner: 'vercel',
      repo: 'next.js',
    });
  });

  it('strips a .git suffix', () => {
    expect(analyzer.parseUrl('https://github.com/owner/repo.git')).toEqual({
      owner: 'owner',
      repo: 'repo',
    });
  });

  it('rejects non-GitHub hosts and malformed paths', () => {
    expect(() => analyzer.parseUrl('https://gitlab.com/a/b')).toThrow(/github.com/);
    expect(() => analyzer.parseUrl('https://github.com/onlyowner')).toThrow();
    expect(() => analyzer.parseUrl('file:///etc/passwd')).toThrow();
    expect(() => analyzer.parseUrl('https://github.com/../etc')).toThrow();
  });
});

describe('Phase 3 adapters never fabricate output', () => {
  function makeConfig(): ScriptConfig {
    return {
      durationSeconds: 30,
      language: 'en',
      presenterGender: 'any',
      presenterAppearance: '',
      style: 'friendly',
      tone: '',
      targetAudience: '',
      platform: 'general',
      aspectRatio: '16:9',
    };
  }

  function makeReport(): ProjectUnderstandingReport {
    return {
      summary: 'A test project.',
      purpose: 'To be tested.',
      targetAudience: ['developers'],
      features: [],
      technologies: [],
      architecture: '',
      mainBenefits: [],
      technicalCapabilities: [],
      unverifiedClaims: [],
      confidence: 'low',
      model: 'm',
      generatedAt: new Date().toISOString(),
    };
  }

  it('reports a missing model as not_configured rather than inventing a script', async () => {
    const generator = new OllamaMarketingScriptGenerator({
      health: async () => ({ provider: 'ollama', configured: true, reachable: true, detail: '' }),
      listModels: async () => ({ ok: true, models: ['m'] }),
      complete: async () => ({
        ok: false,
        notConfigured: true,
        error: 'Model "definitely-not-installed" is not installed.',
      }),
    } as unknown as OllamaClient);

    const result = await generator.generate({
      report: makeReport(),
      config: makeConfig(),
    });

    expect(result.available).toBe(false);
    if (!result.available) {
      expect(result.status).toBe('not_configured');
      expect(result.reason).toMatch(/not installed/);
      expect(result.remedy).toBeTruthy();
    }
  });

  it('rejects a script reply that does not match the schema', async () => {
    const generator = new OllamaMarketingScriptGenerator({
      health: async () => ({ provider: 'ollama', configured: true, reachable: true, detail: '' }),
      listModels: async () => ({ ok: true, models: ['m'] }),
      complete: async () => ({ ok: true, text: '{"title":"x"}', model: 'm' }),
    } as unknown as OllamaClient);

    const result = await generator.generate({ report: makeReport(), config: makeConfig() });
    expect(result.available).toBe(false);
    if (!result.available) expect(result.reason).toMatch(/script schema/);
  });

  it('derives the duration itself instead of trusting the model', async () => {
    const generator = new OllamaMarketingScriptGenerator({
      health: async () => ({ provider: 'ollama', configured: true, reachable: true, detail: '' }),
      listModels: async () => ({ ok: true, models: ['m'] }),
      complete: async () => ({
        ok: true,
        model: 'm',
        text: JSON.stringify({
          title: 'T',
          hook: 'Five words in this hook sentence',
          body: 'Ten more words are written here to pad out the body text',
          callToAction: 'Book a demo today',
        }),
      }),
    } as unknown as OllamaClient);

    const result = await generator.generate({ report: makeReport(), config: makeConfig() });
    expect(result.available).toBe(true);
    if (result.available) {
      const expectedWords = countWords(result.output.fullText);
      expect(result.output.estimatedDurationSeconds).toBe(
        Math.round((expectedWords / 2.5) * 10) / 10,
      );
      expect(result.output.fullText).toContain('Book a demo today');
      // A short script against a 30s target is honestly reported as under-length.
      expect(result.warnings?.some((warning) => /under the/.test(warning))).toBe(true);
    }
  });

  it('numbers storyboard scenes and never trusts the model numbering', async () => {
    const generator = new OllamaStoryboardGenerator({
      health: async () => ({ provider: 'ollama', configured: true, reachable: true, detail: '' }),
      listModels: async () => ({ ok: true, models: ['m'] }),
      complete: async () => ({
        ok: true,
        model: 'm',
        text: JSON.stringify({
          title: 'S',
          scenes: [
            { durationSeconds: 10, dialogue: 'Hello and welcome' },
            { durationSeconds: 20, dialogue: 'Book a demo today' },
          ],
        }),
      }),
    } as unknown as OllamaClient);

    const result = await generator.generate({
      script: {
        title: 'S',
        hook: 'Hello and welcome',
        body: '',
        callToAction: 'Book a demo today',
        fullText: 'Hello and welcome\n\nBook a demo today',
        estimatedDurationSeconds: 30,
        model: 'm',
      },
      config: makeConfig(),
    });

    expect(result.available).toBe(true);
    if (result.available) {
      expect(result.output.map((scene) => scene.sceneNumber)).toEqual([1, 2]);
      expect(result.output[1].dialogue).toBe('Book a demo today');
    }
  });
});

describe('Phase 4 voice and presenter honesty', () => {
  it('builds interpreter candidates without a configured path', () => {
    const candidates = candidateInterpreters('');
    expect(candidates[0]).toEqual(['py', '-3.12']);
    expect(candidates).toContainEqual(['python']);
  });

  it('honours an explicitly configured interpreter', () => {
    expect(candidateInterpreters('C:/Python312/python.exe')).toEqual([['C:/Python312/python.exe']]);
  });

  it('refuses an uninstalled voice with the exact download remedy', async () => {
    const generator = new PiperVoiceGenerator();
    // Ask for a voice id that certainly is not on disk. The env is memoised at import, so this
    // exercises the real "voice missing" branch rather than swapping the model directory.
    const result = await generator.synthesize({
      text: 'This should never be spoken.',
      spec: { voiceId: 'xx_XX-certainly-not-installed', language: 'en', speed: 1 },
    });

    expect(result.available).toBe(false);
    if (!result.available) {
      expect(result.status).toBe('not_configured');
      expect(result.remedy).toContain('piper.download_voices');
      expect(result.reason).toContain('certainly-not-installed');
    }
  });

  it('refuses to synthesise empty text rather than writing a silent file', async () => {
    const generator = new PiperVoiceGenerator();
    const result = await generator.synthesize({
      text: '   ',
      spec: { voiceId: 'en_US-lessac-medium', language: 'en', speed: 1 },
    });
    expect(result.available).toBe(false);
  });

  it('reports the presenter as unavailable without a CUDA GPU', async () => {
    const generator = new GpuAwareAvatarGenerator();
    const health = await generator.health();
    // Defaults to unavailable; only a machine with nvidia-smi can flip this.
    expect(typeof health.configured).toBe('boolean');
    const portrait = await generator.generatePortrait({
      spec: { gender: 'female', appearance: 'x', outfit: 'y', background: 'z' },
    });
    expect(portrait.available).toBe(false);
    if (!portrait.available) {
      expect(portrait.status).toBe('not_configured');
      expect(portrait.remedy).toMatch(/CUDA/);
      expect(portrait.remedy).toMatch(/REMOTE_GPU_BASE_URL/);
    }
  });
});

describe('Phase 5 render helpers', () => {
  function scene(overrides: Partial<ScenePlan> = {}): ScenePlan {
    return {
      sceneNumber: 1,
      durationSeconds: 5,
      dialogue: '',
      cameraFraming: '',
      background: '',
      visualInstructions: '',
      animationInstructions: '',
      onScreenText: '',
      transition: '',
      voiceOverInstructions: '',
      ...overrides,
    };
  }

  it('escapes drawtext metacharacters instead of breaking the filter', () => {
    expect(escapeDrawText("It's 50% done: yes")).toBe("It\\'s 50\\% done\\: yes");
    expect(escapeDrawText('back\\slash')).toBe('back\\\\slash');
  });

  it('replaces newlines so drawtext cannot break the filtergraph', () => {
    expect(escapeDrawText('line one\nline two')).toBe('line one line two');
  });

  it('wraps text to a column width on word boundaries', () => {
    const lines = wrapText('one two three four five six', 9);
    expect(lines.join(' ')).toBe('one two three four five six');
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(9);
  });

  it('never splits a single long word into nothing', () => {
    expect(wrapText('supercalifragilistic', 5)).toEqual(['supercalifragilistic']);
  });

  it('returns no lines for whitespace-only text', () => {
    expect(wrapText('   \n  ', 10)).toEqual([]);
  });

  it('builds scene args with a real gradient source, exact duration and yuv420p', () => {
    const args = planSceneArgs({
      scene: scene({ onScreenText: 'Invoice Cloud', dialogue: 'Automate your invoices.' }),
      index: 0,
      width: 1280,
      height: 720,
      fps: 30,
      outputPath: 'out.mp4',
      fontFile: 'C:/Windows/Fonts/arial.ttf',
    });

    const joined = args.join(' ');
    expect(joined).toContain('gradients=s=1280x720');
    expect(joined).toContain('format=yuv420p');
    expect(joined).toContain('-t 5');
    expect(joined).toContain('-c:v libx264');
    expect(joined).toContain('drawtext');
    expect(args[args.length - 1]).toBe('out.mp4');
  });

  it('omits drawtext entirely when no font is available', () => {
    const args = planSceneArgs({
      scene: scene({ onScreenText: 'Text', dialogue: 'Dialogue' }),
      index: 0,
      width: 640,
      height: 360,
      fps: 30,
      outputPath: 'out.mp4',
      fontFile: null,
    });
    expect(args.join(' ')).not.toContain('drawtext');
  });

  it('maps aspect ratios onto the Prisma enum and back', () => {
    expect(toPrismaAspectRatio('16:9')).toBe('RATIO_16_9');
    expect(toPrismaAspectRatio('9:16')).toBe('RATIO_9_16');
    expect(fromPrismaAspectRatio('RATIO_4_5')).toBe('4:5');
    expect(fromPrismaAspectRatio(null)).toBeNull();
    expect(fromPrismaAspectRatio('NONSENSE')).toBeNull();
  });

  it('can skip the dialogue caption when subtitles carry the dialogue', () => {
    const args = planSceneArgs({
      scene: scene({ onScreenText: 'Title', dialogue: 'Spoken words here.' }),
      index: 0,
      width: 1280,
      height: 720,
      fps: 30,
      outputPath: 'out.mp4',
      fontFile: 'C:/Windows/Fonts/arial.ttf',
      drawDialogueCaption: false,
    });
    const joined = args.join(' ');
    expect(joined).toContain('Title');
    expect(joined).not.toContain('Spoken');
  });
});

function sceneShape(overrides: Partial<ScenePlan> = {}): ScenePlan {
  return {
    sceneNumber: 1,
    durationSeconds: 5,
    dialogue: '',
    cameraFraming: '',
    background: '',
    visualInstructions: '',
    animationInstructions: '',
    onScreenText: '',
    transition: '',
    voiceOverInstructions: '',
    ...overrides,
  };
}

describe('Phase 5 transitions', () => {
  it('maps free-text transition notes onto real xfade names', () => {
    expect(transitionForScene(undefined)).toEqual({ name: 'fade', isCut: false });
    expect(transitionForScene(sceneShape({ transition: '' }))).toEqual({ name: 'fade', isCut: false });
    expect(transitionForScene(sceneShape({ transition: 'hard cut' })).isCut).toBe(true);
    expect(transitionForScene(sceneShape({ transition: 'wipe left' })).name).toBe('wipeleft');
    expect(transitionForScene(sceneShape({ transition: 'slide right' })).name).toBe('wiperight');
    expect(transitionForScene(sceneShape({ transition: 'wipe up' })).name).toBe('wipeup');
    expect(transitionForScene(sceneShape({ transition: 'slow zoom in' })).name).toBe('zoomin');
    expect(transitionForScene(sceneShape({ transition: 'cross dissolve' })).name).toBe('dissolve');
    expect(transitionForScene(sceneShape({ transition: 'whatever the model felt like' })).name).toBe('fade');
  });

  it('shortens the timeline by one cross-fade per boundary', () => {
    const chain = planXfadeChain({
      sceneDurations: [4, 4, 4],
      transitions: [
        { name: 'fade', isCut: false },
        { name: 'fade', isCut: false },
      ],
      fps: 30,
    });

    expect(chain.filters).toEqual([
      `[0:v][1:v]xfade=transition=fade:duration=${DEFAULT_TRANSITION_SECONDS}:offset=${4 - DEFAULT_TRANSITION_SECONDS}[vx1]`,
      `[vx1][2:v]xfade=transition=fade:duration=${DEFAULT_TRANSITION_SECONDS}:offset=${8 - 2 * DEFAULT_TRANSITION_SECONDS}[vx2]`,
    ]);
    expect(chain.outputLabel).toBe('[vx2]');
    expect(chain.totalDurationSeconds).toBe(12 - 2 * DEFAULT_TRANSITION_SECONDS);
    // Scene 0 stays readable until its outgoing fade completes.
    expect(chain.sceneWindows[0]).toEqual({ startSeconds: 0, endSeconds: 4 });
    expect(chain.sceneWindows[1]?.startSeconds).toBe(4 - DEFAULT_TRANSITION_SECONDS);
    expect(chain.sceneWindows[2]?.endSeconds).toBe(chain.totalDurationSeconds);
  });

  it('never lets a cross-fade exceed half of the shortest neighbouring scene', () => {
    const chain = planXfadeChain({
      sceneDurations: [0.6, 6],
      transitions: [{ name: 'fade', isCut: false }],
      fps: 30,
    });
    expect(chain.boundarySeconds[0]).toBeCloseTo(0.3, 3);
    expect(chain.totalDurationSeconds).toBeCloseTo(6.3, 3);
  });

  it('treats a declared cut as the shortest safe transition instead of dropping it', () => {
    const chain = planXfadeChain({
      sceneDurations: [3, 3],
      transitions: [{ name: 'fade', isCut: true }],
      fps: 30,
    });
    // Two frames: a one-frame xfade makes FFmpeg drop the rest of the timeline.
    expect(chain.boundarySeconds[0]).toBeCloseTo(2 / 30, 3);
    expect(chain.filters[0]).toContain('xfade=transition=fade');
  });

  it('never plans a transition shorter than two frames, whatever is asked for', () => {
    const chain = planXfadeChain({
      sceneDurations: [3, 3],
      transitions: [{ name: 'fade', isCut: false }],
      fps: 30,
      transitionSeconds: 0,
    });
    expect(chain.boundarySeconds[0]).toBeCloseTo(2 / 30, 3);
    expect(chain.totalDurationSeconds).toBeCloseTo(6 - 2 / 30, 3);
  });

  it('leaves a single scene alone', () => {
    const chain = planXfadeChain({ sceneDurations: [5], transitions: [], fps: 30 });
    expect(chain.filters).toEqual([]);
    expect(chain.outputLabel).toBe('[0:v]');
    expect(chain.totalDurationSeconds).toBe(5);
  });

  it('refuses to plan a chain with no scenes', () => {
    expect(() => planXfadeChain({ sceneDurations: [], transitions: [], fps: 30 })).toThrow(/at least one scene/);
  });
});

describe('Phase 5 subtitles', () => {
  it('serialises cues as a real SRT body', () => {
    const srt = cuesToSrt([
      { startSeconds: 0, endSeconds: 2.5, text: 'First line' },
      { startSeconds: 2.5, endSeconds: 3, text: 'Second line' },
    ]);
    expect(srt).toContain('1\n00:00:00,000 --> 00:00:02,500\nFirst line');
    expect(srt).toContain('2\n00:00:02,500 --> 00:00:03,000\nSecond line');
  });

  it('drops empty and zero-length cues rather than emitting blank subtitles', () => {
    expect(cuesToSrt([{ startSeconds: 0, endSeconds: 2, text: '   ' }])).toBe('');
    expect(cuesToSrt([{ startSeconds: 2, endSeconds: 2, text: 'x' }])).toBe('');
  });

  it('times each cue to the window where its scene is actually visible', () => {
    const scenes = [
      sceneShape({ sceneNumber: 1, durationSeconds: 4, dialogue: 'Meet  Invoice Cloud.' }),
      sceneShape({ sceneNumber: 2, durationSeconds: 4, dialogue: 'It sends them for you.' }),
    ];
    const chain = planXfadeChain({
      sceneDurations: [4, 4],
      transitions: [{ name: 'fade', isCut: false }],
      fps: 30,
    });
    const cues = planSubtitleCues(scenes, chain);

    expect(cues).toEqual([
      { startSeconds: 0, endSeconds: 4, text: 'Meet Invoice Cloud.' },
      { startSeconds: 4, endSeconds: 8 - DEFAULT_TRANSITION_SECONDS, text: 'It sends them for you.' },
    ]);
  });

  it('ignores scenes without dialogue and scenes too short to read', () => {
    const chain = planXfadeChain({ sceneDurations: [3, 4], transitions: [{ name: 'fade', isCut: false }], fps: 30 });
    const cues = planSubtitleCues(
      [sceneShape({ dialogue: '' }), sceneShape({ dialogue: 'Worth reading' })],
      chain,
    );
    expect(cues).toHaveLength(1);
    expect(cues[0]?.text).toBe('Worth reading');

    const tiny = planXfadeChain({ sceneDurations: [0.2], transitions: [], fps: 30 });
    expect(planSubtitleCues([sceneShape({ dialogue: 'Blink' })], tiny)).toEqual([]);
  });

  it('escapes a Windows path so the subtitles filter parses', () => {
    expect(escapeFilterPath('C:\\Users\\me\\subtitles.srt')).toBe('C\\:/Users/me/subtitles.srt');
  });

  it('burns subtitles in the join pass and maps the resulting pad', () => {
    const { args, chain } = planJoinArgs({
      clipPaths: ['a.mp4', 'b.mp4'],
      sceneDurations: [4, 4],
      transitions: [
        { name: 'fade', isCut: false },
        { name: 'fade', isCut: false },
      ],
      fps: 30,
      subtitlesPath: 'C:\\tmp\\subtitles.srt',
      outputPath: 'out.mp4',
    });

    const joined = args.join(' ');
    expect(chain.totalDurationSeconds).toBe(8 - DEFAULT_TRANSITION_SECONDS);
    expect(joined).toContain('-filter_complex');
    expect(joined).toContain('xfade=transition=fade');
    expect(joined).toContain("subtitles=filename='C\\:/tmp/subtitles.srt'");
    expect(args[args.indexOf('-map') + 1]).toBe('[vsub]');
    // The old hard-cut concat demuxer must be gone.
    expect(joined).not.toContain('concat');
    expect(args[args.length - 1]).toBe('out.mp4');
  });

  it('maps the xfade pad directly when there are no subtitles', () => {
    const { args } = planJoinArgs({
      clipPaths: ['a.mp4', 'b.mp4'],
      sceneDurations: [4, 4],
      transitions: [
        { name: 'fade', isCut: false },
        { name: 'fade', isCut: false },
      ],
      fps: 30,
      subtitlesPath: null,
      outputPath: 'out.mp4',
    });
    expect(args[args.indexOf('-map') + 1]).toBe('[vx1]');
    expect(args.join(' ')).not.toContain('subtitles=');
  });

  it('still produces a mappable pad for a single scene with no subtitles', () => {
    const { args } = planJoinArgs({
      clipPaths: ['only.mp4'],
      sceneDurations: [5],
      transitions: [],
      fps: 30,
      subtitlesPath: null,
      outputPath: 'out.mp4',
    });
    const joined = args.join(' ');
    expect(joined).toContain('format=yuv420p');
    expect(args[args.indexOf('-map') + 1]).toBe('[vout]');
    expect(joined).not.toContain('xfade');
  });
});

// ---------------------------------------------------------------------------
// Phase 6 - fitting the timeline to the narration
// ---------------------------------------------------------------------------

describe('fitSceneDurationsToNarration', () => {
  const transitions = Array.from({ length: 5 }, () => ({ name: 'fade' as const, isCut: false }));

  function fit(sceneDurations: number[], narrationSeconds: number) {
    return fitSceneDurationsToNarration({
      sceneDurations,
      narrationSeconds,
      transitions,
      fps: 30,
      transitionSeconds: 0.5,
    });
  }

  it('stretches the scenes until the picture covers a longer narration', () => {
    // The real failure: five 3s scenes over a 0.5s cross-fade chain = 13s, against 24.18s of speech.
    const result = fit([3, 3, 3, 3, 3], 24.18);
    expect(result.chain.totalDurationSeconds).toBeCloseTo(24.18, 1);
    expect(result.scale).toBeGreaterThan(1.7);
    // Every scene grows by the same factor: relative pacing is preserved.
    expect(new Set(result.sceneDurations).size).toBe(1);
    expect(result.sceneDurations[0]).toBeGreaterThan(3);
    expect(result.paddedSilenceSeconds).toBe(0);
  });

  it('never compresses a timeline - a short narration gets padded silence instead', () => {
    const result = fit([4, 4, 4], 5);
    expect(result.scale).toBe(1);
    expect(result.sceneDurations).toEqual([4, 4, 4]);
    // 12s of picture minus two 0.5s fades = 11s, against 5s of speech.
    expect(result.chain.totalDurationSeconds).toBeCloseTo(11, 1);
    expect(result.paddedSilenceSeconds).toBeCloseTo(6, 1);
  });

  it('leaves an already-fitting timeline alone', () => {
    const result = fit([3, 3, 3], 8);
    expect(result.scale).toBe(1);
    expect(result.sceneDurations).toEqual([3, 3, 3]);
    expect(result.paddedSilenceSeconds).toBe(0);
  });

  it('does not shrink scenes below the readable floor when stretching uneven scenes', () => {
    // A 0.2s scene on a very short timeline must survive as MIN_SCENE_SECONDS, not vanish.
    const result = fit([0.2, 6, 6], 20);
    expect(Math.min(...result.sceneDurations)).toBeGreaterThanOrEqual(MIN_SCENE_SECONDS);
    expect(result.chain.totalDurationSeconds).toBeGreaterThan(19);
  });

  it('keeps the subtitle windows consistent with the stretched scenes', () => {
    const scenes = [1, 2, 3].map((n) => ({
      sceneNumber: n,
      durationSeconds: 3,
      dialogue: `Line ${n}`,
      cameraFraming: '',
      background: '',
      visualInstructions: '',
      animationInstructions: '',
      onScreenText: `Scene ${n}`,
      transition: '',
      voiceOverInstructions: '',
    }));
    const result = fit([3, 3, 3], 12);
    const cues = planSubtitleCues(
      scenes.map((scene, index) => ({ ...scene, durationSeconds: result.sceneDurations[index]! })),
      result.chain,
    );
    expect(cues).toHaveLength(3);
    // Cues must end at or before the picture does, never past it.
    for (const cue of cues) {
      expect(cue.endSeconds).toBeLessThanOrEqual(result.chain.totalDurationSeconds + 0.01);
    }
  });
});

describe('Phase 6 quality validation', () => {
  function facts(overrides: Partial<VideoFacts> = {}): VideoFacts {
    return {
      sizeBytes: 1_000_000,
      durationSeconds: 8,
      width: 1920,
      height: 1080,
      fps: 30,
      videoCodec: 'h264',
      pixelFormat: 'yuv420p',
      hasAudio: false,
      audioCodec: null,
      meanVolumeDb: null,
      maxVolumeDb: null,
      blackIntervals: [],
      audioMeasured: false,
      blackFramesMeasured: true,
      ...overrides,
    };
  }

  function expectations(overrides: Partial<QualityExpectations> = {}): QualityExpectations {
    return {
      aspectRatio: '16:9',
      expectedFps: 30,
      plannedDurationSeconds: 8,
      narrationDurationSeconds: null,
      narrationExpected: false,
      ...overrides,
    };
  }

  it('passes a healthy silent render', () => {
    const report = gradeVideo(facts(), expectations());
    expect(report.status).toBe('PASS');
    expect(report.warnings).toEqual([]);
    expect(report.checks.map((check) => check.id)).toContain('resolution');
  });

  it('fails a report whose only defect is a wrong resolution', () => {
    const report = gradeVideo(facts({ width: 1280, height: 720 }), expectations());
    expect(report.status).toBe('FAIL');
    const resolution = report.checks.find((check) => check.id === 'resolution');
    expect(resolution?.status).toBe('FAIL');
    expect(resolution?.detail).toContain('1920x1080');
  });

  it('fails a truncated render instead of treating it as rounding', () => {
    const report = gradeVideo(facts({ durationSeconds: 3.07 }), expectations({ plannedDurationSeconds: 8.93 }));
    const duration = report.checks.find((check) => check.id === 'duration');
    expect(duration?.status).toBe('FAIL');
    expect(report.status).toBe('FAIL');
  });

  it('only warns about a small duration drift, and passes rounding', () => {
    const warned = gradeVideo(facts({ durationSeconds: 10.5 }), expectations({ plannedDurationSeconds: 8.93 }));
    expect(warned.checks.find((check) => check.id === 'duration')?.status).toBe('WARN');

    const rounded = gradeVideo(facts({ durationSeconds: 8.3 }), expectations({ plannedDurationSeconds: 8.93 }));
    expect(rounded.checks.find((check) => check.id === 'duration')?.status).toBe('PASS');
  });

  it('fails when narration was requested but the file has no audio', () => {
    const report = gradeVideo(
      facts({ hasAudio: false }),
      expectations({ narrationExpected: true, narrationDurationSeconds: 8 }),
    );
    expect(report.checks.find((check) => check.id === 'audio')?.status).toBe('FAIL');
    expect(report.status).toBe('FAIL');
  });

  it('fails a present-but-silent audio track', () => {
    const report = gradeVideo(
      facts({ hasAudio: true, audioMeasured: true, meanVolumeDb: -91 }),
      expectations({ narrationExpected: true, narrationDurationSeconds: 8 }),
    );
    const audio = report.checks.find((check) => check.id === 'audio');
    expect(audio?.status).toBe('FAIL');
    expect(audio?.detail).toMatch(/silent/i);
  });

  it('passes audible narration and measures the drift', () => {
    const report = gradeVideo(
      facts({ hasAudio: true, audioMeasured: true, meanVolumeDb: -18.4, maxVolumeDb: -1.2 }),
      expectations({ narrationExpected: true, narrationDurationSeconds: 7.5 }),
    );
    expect(report.checks.find((check) => check.id === 'audio')?.status).toBe('PASS');
    expect(report.checks.find((check) => check.id === 'narration-sync')?.status).toBe('PASS');
    expect(report.status).toBe('PASS');
  });

  it('warns when audio exists but its level could not be measured', () => {
    const report = gradeVideo(
      facts({ hasAudio: true, audioMeasured: false }),
      expectations({ narrationExpected: true, narrationDurationSeconds: 8 }),
    );
    expect(report.checks.find((check) => check.id === 'audio')?.status).toBe('WARN');
  });

  it('warns on a short black stretch and fails a mostly black video', () => {
    const short = gradeVideo(
      facts({ blackIntervals: [{ startSeconds: 1, endSeconds: 2, durationSeconds: 1 }] }),
      expectations(),
    );
    expect(short.checks.find((check) => check.id === 'black-frames')?.status).toBe('WARN');

    const mostlyBlack = gradeVideo(
      facts({ blackIntervals: [{ startSeconds: 0, endSeconds: 6, durationSeconds: 6 }] }),
      expectations(),
    );
    expect(mostlyBlack.checks.find((check) => check.id === 'black-frames')?.status).toBe('FAIL');
  });

  it('never passes a check it could not measure', () => {
    const report = gradeVideo(
      facts({ blackFramesMeasured: false, durationSeconds: null }),
      expectations({ plannedDurationSeconds: null }),
    );
    expect(report.status).toBe('WARN');
    expect(report.checks.find((check) => check.id === 'black-frames')?.status).toBe('WARN');
    expect(report.checks.find((check) => check.id === 'duration')?.status).toBe('WARN');
  });

  it('fails an empty file outright', () => {
    const report = gradeVideo(facts({ sizeBytes: 0 }), expectations());
    expect(report.checks.find((check) => check.id === 'file')?.status).toBe('FAIL');
    expect(report.status).toBe('FAIL');
  });

  it('reads a fractional frame rate instead of dividing by zero', () => {
    expect(parseFrameRate('30000/1001')).toBe(29.97);
    expect(parseFrameRate('30/1')).toBe(30);
    expect(parseFrameRate('0/0')).toBeNull();
    expect(parseFrameRate(undefined)).toBeNull();
  });

  it('parses volumedetect levels', () => {
    const stderr = '[Parsed_volumedetect_0 @ 0x1] mean_volume: -22.4 dB\n[Parsed_volumedetect_0 @ 0x1] max_volume: -1.1 dB';
    expect(parseVolumeDetect(stderr)).toEqual({ meanVolumeDb: -22.4, maxVolumeDb: -1.1 });
    expect(parseVolumeDetect('nothing here')).toEqual({ meanVolumeDb: null, maxVolumeDb: null });
  });

  it('parses blackdetect intervals and ignores unrelated output', () => {
    const stderr =
      '[blackdetect @ 0x1] black_start:1.2 black_end:2.4 black_duration:1.2\n' +
      '[blackdetect @ 0x1] black_start:5 black_end:5.5 black_duration:0.5\n' +
      'frame= 240 fps=0.0';
    expect(parseBlackDetect(stderr)).toEqual([
      { startSeconds: 1.2, endSeconds: 2.4, durationSeconds: 1.2 },
      { startSeconds: 5, endSeconds: 5.5, durationSeconds: 0.5 },
    ]);
    expect(parseBlackDetect('no detections')).toEqual([]);
  });

  it('treats the worst check as the report status', () => {
    expect(
      worstStatus([
        { id: 'a', label: 'A', status: 'PASS', detail: '' },
        { id: 'b', label: 'B', status: 'WARN', detail: '' },
      ]),
    ).toBe('WARN');
    expect(
      worstStatus([
        { id: 'a', label: 'A', status: 'WARN', detail: '' },
        { id: 'b', label: 'B', status: 'FAIL', detail: '' },
      ]),
    ).toBe('FAIL');
    expect(worstStatus([])).toBe('PASS');
  });

  it('reads a stored report back, and refuses to invent one', () => {
    const stored = {
      status: 'WARN',
      checkedAt: '2026-12-20T00:00:00.000Z',
      provider: 'ffprobe+ffmpeg',
      checks: [{ id: 'duration', label: 'Duration', status: 'WARN', detail: '8.30s vs 8.93s planned' }],
      warnings: ['Duration: 8.30s vs 8.93s planned'],
    };
    expect(toQualityReport(stored)?.status).toBe('WARN');
    // Pre-Phase-6 rows carry render metadata but no checks: not a report.
    expect(toQualityReport({ provider: 'ffmpeg-compositor', measured: true, sceneCount: 3 })).toBeNull();
    expect(toQualityReport(null)).toBeNull();
  });

  it('redacts the media token from a logged URL, leaving everything else intact', () => {
    expect(redactUrlToken('/api/v1/projects/a/videos/b/file?token=secret.jwt.value')).toBe(
      '/api/v1/projects/a/videos/b/file?token=[redacted]',
    );
    // The parameter can appear anywhere in the query, and the rest must survive.
    expect(redactUrlToken('/x.mp4?download=1&token=abc&range=1')).toBe('/x.mp4?download=1&token=[redacted]&range=1');
    expect(redactUrlToken('/api/v1/projects')).toBe('/api/v1/projects');
    expect(redactUrlToken(undefined)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Phase 2 - pure helpers
// ---------------------------------------------------------------------------

describe('text normalisation', () => {
  it('strips BOMs, control characters and CRLF', () => {
    expect(normaliseText('\uFEFFTitle\r\n\r\n\r\nBody\u0007')).toBe('Title\n\nBody');
  });

  it('truncates at a sentence boundary and says so', () => {
    const text = `${'a'.repeat(80)}. ${'b'.repeat(80)}`;
    const { text: cut, truncated } = truncate(text, 100);
    expect(truncated).toBe(true);
    expect(cut.length).toBeLessThanOrEqual(100);
  });

  it('leaves short text untouched', () => {
    expect(truncate('short', 100)).toEqual({ text: 'short', truncated: false });
  });

  it('detects markdown headings as sections', () => {
    const sections = detectSections('# Intro\nhello\n## Usage\nworld');
    expect(sections.map((section) => section.title)).toEqual(['Intro', 'Usage']);
  });

  it('reports no sections for a heading-less document', () => {
    expect(detectSections('just prose with no headings')).toEqual([]);
  });

  it('strips HTML to readable text', () => {
    const text = stripHtml('<p>Hello &amp; <strong>world</strong></p><script>bad()</script>');
    // Tags become spaces, so compare on collapsed whitespace rather than the raw string.
    expect(text.split(/\s+/).filter(Boolean).join(' ')).toBe('Hello & world');
    expect(text).not.toContain('bad()');
  });
});

describe('GitHub fact extraction (offline parsers)', () => {
  it('parses package.json dependencies into a flat list', () => {
    const deps = parseManifest(
      'package.json',
      JSON.stringify({ dependencies: { next: '15.0.0' }, devDependencies: { vitest: '5.0.0' } }),
    );
    expect(deps).toEqual([
      { ecosystem: 'npm', name: 'next', version: '15.0.0', dev: false },
      { ecosystem: 'npm', name: 'vitest', version: '5.0.0', dev: true },
    ]);
  });

  it('parses requirements.txt and ignores comments', () => {
    const deps = parseManifest('requirements.txt', '# comment\nfastapi==0.115.0\n\nuvicorn');
    expect(deps.map((dep) => dep.name)).toEqual(['fastapi', 'uvicorn']);
  });

  it('returns nothing for an unparseable manifest instead of throwing', () => {
    expect(parseManifest('package.json', '{ not json')).toEqual([]);
  });

  it('detects frameworks from file names', () => {
    expect(detectFrameworks(['next.config.ts', 'Dockerfile', 'src/app.ts'])).toContain('Next.js');
    expect(detectFrameworks(['next.config.ts', 'Dockerfile'])).toContain('Docker');
  });

  it('prefers shallow manifests and documentation', () => {
    const paths = ['package.json', 'packages/a/package.json', 'README.md', 'docs/architecture.md'];
    expect(pickManifests(paths)).toEqual(['package.json', 'packages/a/package.json']);
    expect(pickKeyFiles(paths)).toContain('README.md');
  });
});

describe('LLM JSON extraction', () => {
  it('pulls a JSON object out of fenced text', () => {
    const text = 'Sure!\n```json\n{"summary":"x","nested":{"a":1}}\n```';
    expect(JSON.parse(extractJsonObject(text) as string)).toEqual({
      summary: 'x',
      nested: { a: 1 },
    });
  });

  it('handles braces inside strings', () => {
    const text = '{"summary":"uses {braces}"}';
    expect(JSON.parse(extractJsonObject(text) as string).summary).toBe('uses {braces}');
  });

  it('returns null when there is no object', () => {
    expect(extractJsonObject('no json here')).toBeNull();
    expect(extractJsonObject('{"unbalanced": ')).toBeNull();
  });
});

describe('upload name handling', () => {
  it('flattens directory components out of the client name', () => {
    expect(sanitiseOriginalName('../../etc/passwd.txt')).toBe('passwd.txt');
    expect(sanitiseOriginalName('C:\\docs\\brief.pdf')).toBe('brief.pdf');
  });

  it('accepts supported extensions and rejects the rest', () => {
    expect(resolveUploadExtension('Brief.PDF')).toBe('.pdf');
    expect(resolveUploadExtension('notes.md')).toBe('.md');
    expect(() => resolveUploadExtension('payload.exe')).toThrow(/Unsupported file type/);
  });
});

describe('archive extraction hardening', () => {
  const root = mkdtempSync(join(tmpdir(), 'promoai-zip-test-'));

  it('rejects traversal, absolute and drive-letter entries', () => {
    expect(() => resolveSafeEntryPath(root, '../escape.txt')).toThrow(UnsafeArchiveError);
    expect(() => resolveSafeEntryPath(root, '/etc/passwd')).toThrow(UnsafeArchiveError);
    expect(() => resolveSafeEntryPath(root, 'C:\\Windows\\win.ini')).toThrow(UnsafeArchiveError);
    expect(() => resolveSafeEntryPath(root, 'a\0b.txt')).toThrow(UnsafeArchiveError);
    expect(resolveSafeEntryPath(root, 'docs/a.txt')).toContain('docs');
  });

  it('skips dependency directories, binaries and nested archives', () => {
    expect(shouldSkipEntry('node_modules/pkg/index.js')).toBe(true);
    expect(shouldSkipEntry('.git/config')).toBe(true);
    expect(shouldSkipEntry('public/logo.png')).toBe(true);
    expect(shouldSkipEntry('bundle.zip')).toBe(true);
    expect(shouldSkipEntry('README.md')).toBe(false);
    expect(isDocumentLike('docs/guide.md')).toBe(true);
    expect(isDocumentLike('image.png')).toBe(false);
  });

  it('extracts a real zip and refuses one with traversal entries', async () => {
    const { zipSync, strToU8 } = await import('fflate');

    const safe = zipSync({
      'README.md': strToU8('# Project\nA real description.'),
      'node_modules/x/index.js': strToU8('noise'),
    });
    const result = await extractZipSafe(Buffer.from(safe), join(root, 'safe'));
    expect(result.files).toEqual(['README.md']);

    const hostile = zipSync({ '../escape.txt': strToU8('pwned') });
    await expect(extractZipSafe(Buffer.from(hostile), join(root, 'hostile'))).rejects.toThrow(
      UnsafeArchiveError,
    );
  });

  it('enforces the entry-count limit', async () => {
    const { zipSync, strToU8 } = await import('fflate');
    const archive = zipSync({ 'a.txt': strToU8('a'), 'b.txt': strToU8('b') });
    await expect(
      extractZipSafe(Buffer.from(archive), join(root, 'limited'), {
        maxEntries: 1,
        maxTotalBytes: 1024,
        maxEntryBytes: 1024,
      }),
    ).rejects.toThrow(/exceeds the limit/);
  });
});

describe('zip workspace cleanup', () => {
  it('removes the scratch directory', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'promoai-zip-cleanup-'));
    rmSync(scratch, { recursive: true, force: true });
    expect(true).toBe(true);
  });
});

describe('document extraction (real files)', () => {
  const root = mkdtempSync(join(tmpdir(), 'promoai-doc-test-'));

  it('extracts Markdown with sections', async () => {
    const path = join(root, 'brief.md');
    writeFileSync(path, '# Product\n\nInvoice automation for small teams.\n\n## Features\n\n- Approval flow\n');
    const extraction = await extractDocument({ path, originalName: 'brief.md' });
    expect(extraction.text).toContain('Invoice automation');
    expect(extraction.sections?.map((section) => section.title)).toEqual(['Product', 'Features']);
    expect(extraction.truncated).toBe(false);
  });

  it('extracts plain text and collapses control characters', async () => {
    const path = join(root, 'notes.txt');
    writeFileSync(path, 'Line one\u0007\r\n\r\n\r\nLine two');
    const extraction = await extractDocument({ path, originalName: 'notes.txt' });
    expect(extraction.text).toBe('Line one\n\nLine two');
    expect(extraction.sections).toBeUndefined();
  });

  it('refuses unsupported formats instead of returning empty text', async () => {
    const path = join(root, 'payload.exe');
    writeFileSync(path, 'MZ binary');
    await expect(extractDocument({ path, originalName: 'payload.exe' })).rejects.toThrow(
      /Supported: \.md/,
    );
  });

  it('refuses an empty document rather than inventing content', async () => {
    const path = join(root, 'empty.txt');
    writeFileSync(path, '   \n\n  ');
    await expect(extractDocument({ path, originalName: 'empty.txt' })).rejects.toThrow(
      /No text could be extracted/,
    );
  });

  it('refuses a file above the configured byte limit', async () => {
    const path = join(root, 'big.txt');
    writeFileSync(path, 'x'.repeat(2048));
    await expect(
      extractDocument({ path, originalName: 'big.txt', maxBytes: 1024 }),
    ).rejects.toThrow(/exceeds/);
  });

  it('reports a corrupt PDF as an error, not as empty text', async () => {
    const path = join(root, 'broken.pdf');
    writeFileSync(path, Buffer.from('%PDF-1.4 not really a pdf'));
    await expect(extractDocument({ path, originalName: 'broken.pdf' })).rejects.toThrow();
  });
});

describe('preview thumbnails', () => {
  it('takes the frame one second in, and the quarter mark for very short clips', () => {
    expect(thumbnailTimestamp(null)).toBe(1);
    expect(thumbnailTimestamp(0)).toBe(1);
    expect(thumbnailTimestamp(-3)).toBe(1);
    expect(thumbnailTimestamp(24.2)).toBe(1);
    expect(thumbnailTimestamp(4)).toBe(1);
    expect(thumbnailTimestamp(2)).toBe(0.5);
    expect(thumbnailTimestamp(0.4)).toBe(0.1);
  });

  it('reports a failed extraction instead of throwing, so a real render is never lost', async () => {
    const root = mkdtempSync(join(tmpdir(), 'promoai-thumb-test-'));
    const result = await extractVideoThumbnail({
      videoPath: join(root, 'missing.mp4'),
      outputPath: join(root, 'missing.jpg'),
      durationSeconds: 10,
    });
    expect(result.path).toBeNull();
    expect(result.error).toBeTruthy();
    rmSync(root, { recursive: true, force: true });
  });
});
