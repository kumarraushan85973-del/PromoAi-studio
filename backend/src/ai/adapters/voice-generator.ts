/**
 * Real voice synthesis via Piper (Phase 4).
 *
 * Piper is a small, CPU-friendly neural TTS that emits a real WAV file. This adapter shells
 * out to the Piper CLI with an explicit interpreter and model, then *measures the produced
 * audio* with ffprobe instead of trusting the model's guess at its own duration.
 *
 * Honesty rules (unchanged from earlier phases):
 * - No installed interpreter, no piper module, or no voice model => `not_configured` with the
 *   exact command that would fix it.
 * - A synthesis that produces no file, or an unreadable file, is `failed`. Never silent success.
 */

import { spawn } from 'node:child_process';
import { mkdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type {
  AdapterHealth,
  GenerationResult,
  VoiceGenerator,
  VoiceSpec,
} from '@promoai/shared';
import { getEnv } from '../../config/env.js';
import { adapterLogger, completed, failed, notConfigured } from './helpers.js';
import { probeAudio } from '../../lib/media-probe.js';

/** Piper's built-in sample rate for the medium voices used here. */
const DEFAULT_SAMPLE_RATE = 22_050;

export interface PiperCommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}

/** Run a command to completion, collecting output. Never throws. */
export function runProcess(
  command: string,
  args: string[],
  options: { input?: string; timeoutMs?: number } = {},
): Promise<PiperCommandResult> {
  return new Promise((resolvePromise) => {
    const child = spawn(command, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      resolvePromise({
        code: null,
        stdout,
        stderr,
        error: `Process timed out after ${options.timeoutMs ?? 60_000}ms`,
      });
    }, options.timeoutMs ?? 60_000);

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on('error', (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise({ code: null, stdout, stderr, error: error.message });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolvePromise({ code, stdout, stderr });
    });

    if (options.input !== undefined) {
      child.stdin?.write(options.input);
      child.stdin?.end();
    } else {
      child.stdin?.end();
    }
  });
}

/** Candidate interpreters, most specific first. */
export function candidateInterpreters(configured: string): string[][] {
  if (configured.trim()) return [[configured.trim()]];
  // `py -3.12` is the documented layout on this machine; plain `python` is the portable fallback.
  return [
    ['py', '-3.12'],
    ['python'],
    ['py'],
  ];
}

export class PiperVoiceGenerator implements VoiceGenerator {
  readonly kind = 'voice-generator';
  readonly provider = 'piper';

  /** Resolved once per process: which interpreter actually has piper installed. */
  private resolved: { command: string; prefix: string[] } | null = null;
  private resolvedChecked = false;

  private modelDir(): string {
    return resolve(getEnv().TTS_MODEL_DIR);
  }

  private voiceId(spec?: VoiceSpec): string {
    const requested = spec?.voiceId?.trim();
    return requested && requested.length > 0 ? requested : getEnv().TTS_VOICE;
  }

  private modelPath(voiceId: string): string {
    return join(this.modelDir(), `${voiceId}.onnx`);
  }

  /** Find an interpreter that can import piper. Result is cached. */
  private async findInterpreter(): Promise<{ command: string; prefix: string[] } | null> {
    if (this.resolvedChecked) return this.resolved;
    this.resolvedChecked = true;

    const env = getEnv();
    for (const candidate of candidateInterpreters(env.TTS_PYTHON_PATH)) {
      const [command, ...prefix] = candidate;
      if (!command) continue;
      const probe = await runProcess(command, [...prefix, '-c', 'import piper'], { timeoutMs: 30_000 });
      if (probe.code === 0) {
        this.resolved = { command, prefix };
        return this.resolved;
      }
    }
    return null;
  }

  /** Voices that exist on disk right now. No network, no listing guesswork. */
  async installedVoices(): Promise<string[]> {
    const { readdir } = await import('node:fs/promises');
    try {
      const entries = await readdir(this.modelDir());
      return entries
        .filter((name) => name.endsWith('.onnx'))
        .map((name) => name.slice(0, -'.onnx'.length))
        .sort();
    } catch {
      return [];
    }
  }

  async health(): Promise<AdapterHealth> {
    const env = getEnv();
    if (env.TTS_PROVIDER === 'none') {
      return {
        provider: this.provider,
        configured: false,
        reachable: false,
        detail: 'TTS_PROVIDER=none disables voice synthesis',
      };
    }

    const voices = await this.installedVoices();
    if (voices.length === 0) {
      return {
        provider: this.provider,
        configured: false,
        reachable: false,
        detail:
          `No Piper voice model found in ${this.modelDir()}. ` +
          `Run: py -3.12 -m piper.download_voices ${env.TTS_VOICE} --download-dir ${env.TTS_MODEL_DIR}`,
        endpoint: this.modelDir(),
      };
    }

    const interpreter = await this.findInterpreter();
    if (!interpreter) {
      return {
        provider: this.provider,
        configured: false,
        reachable: false,
        detail:
          'Piper voices are present but no Python interpreter has piper-tts installed. ' +
          'Run: py -3.12 -m pip install piper-tts',
        availableModels: voices,
        endpoint: this.modelDir(),
      };
    }

    const current = this.voiceId();
    const installed = voices.includes(current);
    return {
      provider: this.provider,
      configured: installed,
      reachable: true,
      detail: installed
        ? `Piper is ready (${interpreter.command} ${interpreter.prefix.join(' ')}), voice ${current}, CPU synthesis`
        : `Voice "${current}" is not installed. Available: ${voices.join(', ')}`,
      availableModels: voices,
      currentModel: current,
      endpoint: this.modelDir(),
    };
  }

  /** Piper gives us voices as files; nothing is invented for voices that are not on disk. */
  async listVoices(): Promise<
    GenerationResult<Array<{ id: string; name: string; language: string; gender: string }>>
  > {
    const startedAt = Date.now();
    const voices = await this.installedVoices();
    if (getEnv().TTS_PROVIDER === 'none') {
      return notConfigured({
        provider: this.provider,
        reason: 'TTS_PROVIDER=none disables voice synthesis.',
        remedy: 'Set TTS_PROVIDER=piper and install a Piper voice.',
        startedAt,
      });
    }
    if (voices.length === 0) {
      return notConfigured({
        provider: this.provider,
        reason: `No Piper voice model found in ${this.modelDir()}.`,
        remedy: `Run: py -3.12 -m piper.download_voices ${getEnv().TTS_VOICE} --download-dir ${getEnv().TTS_MODEL_DIR}`,
        startedAt,
      });
    }

    // Piper voice ids encode locale and speaker, e.g. en_US-lessac-medium.
    return completed(
      this.provider,
      voices.map((voice) => {
        const [locale, name] = voice.split('-');
        return {
          id: voice,
          name: name ?? voice,
          language: (locale ?? 'en').replace('_', '-'),
          // Piper voices do not declare gender; report it honestly rather than guess.
          gender: 'neutral',
        };
      }),
      startedAt,
    );
  }

  async synthesize(input: {
    text: string;
    spec: VoiceSpec;
    context?: { requestId?: string; userId?: string; projectId?: string };
  }): Promise<
    GenerationResult<{
      audioPath: string;
      durationSeconds: number;
      sampleRate: number;
      format: 'wav' | 'mp3';
    }>
  > {
    const env = getEnv();
    const startedAt = Date.now();

    if (env.TTS_PROVIDER === 'none') {
      return notConfigured({
        provider: this.provider,
        reason: 'TTS_PROVIDER=none disables voice synthesis.',
        remedy: 'Set TTS_PROVIDER=piper and install a Piper voice.',
        startedAt,
      });
    }

    const text = input.text.trim();
    if (text.length === 0) {
      return failed(this.provider, 'There is no text to narrate.', startedAt);
    }

    const voiceId = this.voiceId(input.spec);
    const modelPath = this.modelPath(voiceId);
    try {
      const info = await stat(modelPath);
      if (!info.isFile()) throw new Error('not a file');
    } catch {
      return notConfigured({
        provider: this.provider,
        reason: `Voice model "${voiceId}" is not installed at ${modelPath}.`,
        remedy: `Run: py -3.12 -m piper.download_voices ${voiceId} --download-dir ${env.TTS_MODEL_DIR}`,
        startedAt,
      });
    }

    const interpreter = await this.findInterpreter();
    if (!interpreter) {
      return notConfigured({
        provider: this.provider,
        reason: 'No Python interpreter with piper-tts was found.',
        remedy: 'Run: py -3.12 -m pip install piper-tts',
        startedAt,
      });
    }

    const outDir = resolve(env.STORAGE_ROOT, 'audio', input.context?.projectId ?? 'shared');
    await mkdir(outDir, { recursive: true });
    const audioPath = join(outDir, `narration-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`);

    const args = [
      ...interpreter.prefix,
      '-m',
      'piper',
      '-m',
      modelPath,
      '-f',
      audioPath,
    ];
    // Piper exposes speed as a length scale: larger is slower.
    if (Number.isFinite(input.spec.speed) && input.spec.speed > 0 && input.spec.speed !== 1) {
      args.push('--length-scale', (1 / input.spec.speed).toFixed(3));
    }

    const result = await runProcess(interpreter.command, args, {
      input: text,
      // Long scripts on a slow CPU need room.
      timeoutMs: 300_000,
    });

    if (result.error) {
      return failed(this.provider, `Piper could not run: ${result.error}`, startedAt);
    }
    if (result.code !== 0) {
      return failed(
        this.provider,
        `Piper exited with code ${result.code}: ${(result.stderr || result.stdout).slice(0, 400).trim()}`,
        startedAt,
      );
    }

    // Measure the artefact rather than trusting what we asked for.
    let durationSeconds: number;
    let sampleRate = DEFAULT_SAMPLE_RATE;
    try {
      const probe = await probeAudio(audioPath);
      if (probe.durationSeconds === null) {
        throw new Error('audio file has no measurable duration');
      }
      durationSeconds = Math.round(probe.durationSeconds * 100) / 100;
      if (probe.sampleRate) sampleRate = probe.sampleRate;
    } catch (error) {
      return failed(
        this.provider,
        `Piper wrote a file that could not be measured (${error instanceof Error ? error.message : String(error)}).`,
        startedAt,
      );
    }

    adapterLogger.info({ voiceId, durationSeconds, audioPath }, 'narration synthesised');

    return completed(
      this.provider,
      { audioPath, durationSeconds, sampleRate, format: 'wav' as const },
      startedAt,
      { model: voiceId },
    );
  }
}
