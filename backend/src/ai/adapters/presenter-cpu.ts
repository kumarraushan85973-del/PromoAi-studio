/**
 * CPU presenter engine - a real portrait and a real presenter video, rendered without a GPU.
 *
 * The GPU adapter (LivePortrait/MuseTalk) cannot run on this host and says so. Rather than leaving
 * the capability permanently dark on CPU-only machines, this adapter renders a presenter with
 * FFmpeg from the definition the user wrote:
 *
 *  - `generatePortrait` draws a stylised vector bust (hair, face, eyes, clothing, background taken
 *    from the spec) and writes a real PNG. It is an illustration, not a photoreal diffusion
 *    portrait, and every payload says so.
 *  - `animate` renders a real MP4: the portrait gets slow breathing motion while the measured
 *    narration drives a live waveform and frequency band, then the audio is muxed in.
 *
 * What it does NOT do is move a mouth in time with speech - that needs a lip-sync model. The
 * result therefore reports `animationMode: 'audio-reactive'`, never `'lip-sync'`, so no caller can
 * present this as a talking head.
 */

import { spawn } from 'node:child_process';
import { mkdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type {
  AdapterHealth,
  AvatarGenerator,
  AvatarSpec,
  GenerationResult,
} from '@promoai/shared';
import { getEnv } from '../../config/env.js';
import { adapterLogger, completed, failed, notConfigured } from './helpers.js';
import { detectCuda } from './avatar-generator.js';
import { probeAudio } from '../../lib/media-probe.js';

export const CPU_PRESENTER_PROVIDER = 'ffmpeg-presenter-cpu';

/** Portrait canvas. Fixed so a given spec always yields the same picture. */
export const PORTRAIT_WIDTH = 1080;
export const PORTRAIT_HEIGHT = 1350; // 4:5, the tallest common social frame

export interface PresenterPalette {
  backdropFrom: string;
  backdropTo: string;
  skin: string;
  clothing: string;
  hair: string;
  lip: string;
  /** Long hair changes the silhouette, so the spec's prose decides which shape to draw. */
  longHair: boolean;
}

const FALLBACK: PresenterPalette = {
  backdropFrom: '313A46',
  backdropTo: '171B21',
  skin: 'D2A184',
  clothing: '26303F',
  hair: '20181A',
  lip: '8C5A4F',
  longHair: false,
};

/**
 * Turn the presenter's prose into concrete colours.
 *
 * The definition holds sentences ("professional, mid-30s", "navy blazer"), so the words that name
 * a colour or a setting are mapped onto a palette and anything unrecognised falls back to a
 * neutral studio look. Deterministic: the same presenter always renders identically.
 */
export function paletteFor(spec: AvatarSpec): PresenterPalette {
  const text = `${spec.outfit} ${spec.background} ${spec.appearance}`.toLowerCase();
  const pick = (rules: Array<[RegExp, string]>, fallback: string): string =>
    rules.find(([pattern]) => pattern.test(text))?.[1] ?? fallback;

  const clothing = pick(
    [
      [/navy|blue|indigo/, '1E3A5F'],
      [/black|charcoal|dark/, '1C1C22'],
      [/grey|gray|silver/, '4A4E57'],
      [/green|olive|emerald/, '1F4535'],
      [/red|maroon|burgundy|crimson/, '5C1F27'],
      [/white|cream|beige/, 'E8E2D6'],
      [/brown|tan|khaki/, '4A3A2A'],
    ],
    FALLBACK.clothing,
  );

  const backdrop = pick(
    [
      [/studio|grey|gray|minimal|neutral/, '2A2F38|14171C'],
      [/office|city|urban|corporate/, '3B414E|1A1D24'],
      [/outdoor|nature|park|garden|green/, '2C4A3B|161F1B'],
      [/warm|sunset|orange|amber|gold/, '5B3A2E|221715'],
      [/blue|cool|tech|modern|futur/, '26364F|111722'],
    ],
    `${FALLBACK.backdropFrom}|${FALLBACK.backdropTo}`,
  );
  const [backdropFrom, backdropTo] = backdrop.split('|') as [string, string];

  const skin = pick(
    [
      // Skin words only: a spec that says "dark hair" must not darken the face.
      [/dark sk|deep sk|ebony|black sk/, '5B3A29'],
      [/brown sk|medium sk/, '9B6A45'],
      [/olive sk|tan sk|warm sk|tanned/, 'B07B52'],
      [/fair sk|pale sk|light sk|fair,|pale,/, 'E7C3A6'],
    ],
    FALLBACK.skin,
  );

  const hair = pick(
    [
      [/blonde|blond|gold/, 'C9A24A'],
      [/grey|gray|silver|white/, 'B8B8BC'],
      [/red|ginger|auburn/, '8A4B24'],
      [/brown/, '3A2A1E'],
      [/black|dark/, '20181A'],
    ],
    FALLBACK.hair,
  );

  const longHair = /long hair|shoulder-length|ponytail|braid|wavy/.test(text);

  return { backdropFrom, backdropTo, skin, clothing, hair, lip: FALLBACK.lip, longHair };
}

/** Build the per-pixel colour expression that draws the bust. Pure, so it can be tested. */
export function portraitFilter(spec: AvatarSpec): string {
  const p = paletteFor(spec);

  const ellipse = (cx: number, cy: number, rx: number, ry: number) =>
    `(pow((X/W-${cx})/${rx},2)+pow((Y/H-${cy})/${ry},2))`;

  const head = ellipse(0.5, 0.34, 0.16, 0.185);
  const hair = ellipse(0.5, 0.325, p.longHair ? 0.205 : 0.172, p.longHair ? 0.25 : 0.198);
  const shoulders = ellipse(0.5, 1.02, 0.52, 0.5);
  const neck = ellipse(0.5, 0.55, 0.055, 0.09);

  const eyeY = 0.315;
  const eyeLeft = ellipse(0.442, eyeY, 0.028, 0.012);
  const eyeRight = ellipse(0.558, eyeY, 0.028, 0.012);
  const mouth = ellipse(0.5, 0.412, 0.045, 0.014);

  // Painted back to front; the first matching rule wins.
  const layers: Array<[string, string]> = [
    [mouth, p.lip],
    [eyeLeft, '141414'],
    [eyeRight, '141414'],
    [head, p.skin],
    [hair, p.hair],
    [neck, p.skin],
    [shoulders, p.clothing],
  ];

  /**
   * One channel's expression: nested `if`s picking that channel's byte from each layer colour,
   * falling back to the vertical gradient. Each colour is split into r/g/b - a 24-bit literal fed
   * to a single channel simply clamps to 255 and the picture comes out grey.
   */
  const channel = (index: 0 | 1 | 2): string => {
    const byte = (colour: string) => `0x${colour.slice(index * 2, index * 2 + 2)}`;
    const from = () => byte(p.backdropFrom);
    const to = () => byte(p.backdropTo);
    let expr = `${from()}+(${to()}-${from()})*Y/H`;

    // Nest from the back of the list to the front, so the first entry ends up outermost - i.e.
    // painted last, and therefore wins. Building forwards would let the shoulders hide the face.
    for (let layerIndex = layers.length - 1; layerIndex >= 0; layerIndex -= 1) {
      const [test, colour] = layers[layerIndex]!;
      expr = `if(lte(${test},1),${byte(colour)},${expr})`;
    }
    return expr;
  };

  // geq works on the *input's* pixel format. On yuv420p the r/g/b expressions only touch luma, so
  // convert to RGB first - otherwise the portrait renders in greyscale.
  return (
    `format=rgb24,geq=r='${channel(0)}':g='${channel(1)}':b='${channel(2)}'`
  );
}

interface ToolRun {
  ok: boolean;
  stdout: string;
  stderr: string;
}

function run(binary: string, args: string[], timeoutMs: number): Promise<ToolRun> {
  return new Promise((resolvePromise) => {
    let settled = false;
    let stdout = '';
    let stderr = '';
    const finish = (result: ToolRun) => {
      if (settled) return;
      settled = true;
      resolvePromise(result);
    };

    let child;
    try {
      child = spawn(binary, args, { windowsHide: true });
    } catch (error) {
      finish({ ok: false, stdout: '', stderr: error instanceof Error ? error.message : String(error) });
      return;
    }

    const timer = setTimeout(() => {
      child.kill();
      finish({ ok: false, stdout, stderr: `${stderr}\n${binary} timed out after ${timeoutMs}ms` });
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout = (stdout + chunk.toString()).slice(-200_000);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-200_000);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      finish({ ok: false, stdout, stderr: error.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      finish({ ok: code === 0, stdout, stderr });
    });
  });
}

export class CpuPresenterGenerator implements AvatarGenerator {
  readonly kind = 'avatar-generator';
  readonly provider = CPU_PRESENTER_PROVIDER;

  /**
   * Always available: FFmpeg is the only dependency, and `health` checks that it really runs
   * rather than only that a path variable is set.
   */
  async health(): Promise<AdapterHealth> {
    const env = getEnv();
    const probe = await run(env.FFMPEG_PATH, ['-hide_banner', '-version'], 10_000);
    if (!probe.ok) {
      return {
        provider: this.provider,
        configured: false,
        reachable: false,
        detail: `The CPU presenter engine needs FFmpeg, which did not run: ${probe.stderr.slice(-200).trim()}`,
      };
    }

    const version = /ffmpeg version (\S+)/.exec(probe.stdout)?.[1] ?? 'unknown';

    // Mention a CUDA GPU when there is one: it is the only route to real lip-sync, and hiding that
    // would make the CPU engine look like the whole story.
    const cuda = await detectCuda();
    const cudaNote = cuda.available
      ? ` A CUDA GPU is present (${cuda.detail}); installing LivePortrait/MuseTalk would add true lip-sync.`
      : '';

    return {
      provider: this.provider,
      configured: true,
      reachable: true,
      detail:
        `CPU presenter engine (FFmpeg ${version}): renders a stylised portrait and an audio-reactive ` +
        `presenter video. The mouth is not lip-synced - that needs a CUDA lip-sync model.${cudaNote}`,
    };
  }

  async generatePortrait(input: {
    spec: AvatarSpec;
    outputPath?: string;
    label?: string;
    sublabel?: string;
    context?: { requestId?: string; userId?: string; projectId?: string };
  }): Promise<GenerationResult<{ imagePath: string; width: number; height: number }>> {
    const startedAt = Date.now();
    const env = getEnv();

    if (!input.outputPath) {
      return notConfigured({
        provider: this.provider,
        reason: 'No output path was supplied for the portrait.',
        remedy: 'Call generatePortrait with an outputPath inside STORAGE_ROOT.',
        startedAt,
      });
    }

    await mkdir(dirname(input.outputPath), { recursive: true });

    // Two real frames with a tiny difference, so the PNG writer has something to encode and the
    // result is a genuine image rather than a one-frame video.
    const args = [
      '-y',
      '-hide_banner',
      '-nostdin',
      '-f',
      'lavfi',
      '-i',
      `color=c=black:s=${PORTRAIT_WIDTH}x${PORTRAIT_HEIGHT}:d=1`,
      '-vf',
      portraitFilter(input.spec),
      '-frames:v',
      '1',
      input.outputPath,
    ];

    const result = await run(env.FFMPEG_PATH, args, 120_000);
    if (!result.ok) {
      adapterLogger.warn({ err: result.stderr.slice(-500) }, 'portrait render failed');
      return failed(
        this.provider,
        `Portrait rendering failed: ${result.stderr.slice(-400).trim() || 'ffmpeg exited non-zero'}`,
        startedAt,
      );
    }

    const info = await stat(input.outputPath).catch(() => null);
    if (!info || info.size === 0) {
      return failed(this.provider, 'Portrait rendering produced an empty file', startedAt);
    }

    return completed(
      this.provider,
      { imagePath: input.outputPath, width: PORTRAIT_WIDTH, height: PORTRAIT_HEIGHT },
      startedAt,
      {
        model: 'geq-vector-bust',
        warnings: [
          'This is a stylised illustration generated from the presenter description, not a photoreal AI portrait.',
        ],
      },
    );
  }

  async animate(input: {
    portraitPath: string;
    audioPath: string;
    outputPath?: string;
    expression?: 'neutral' | 'smile' | 'serious';
    enableGesture?: boolean;
    context?: { requestId?: string; userId?: string; projectId?: string };
  }): Promise<
    GenerationResult<{
      videoPath: string;
      hasAudio: boolean;
      animatedScope: 'face' | 'upper_body' | 'full_body';
      animationMode?: 'lip-sync' | 'audio-reactive';
    }>
  > {
    const startedAt = Date.now();
    const env = getEnv();

    if (!input.outputPath) {
      return notConfigured({
        provider: this.provider,
        reason: 'No output path was supplied for the presenter video.',
        remedy: 'Call animate with an outputPath inside STORAGE_ROOT.',
        startedAt,
      });
    }

    const portrait = await stat(input.portraitPath).catch(() => null);
    if (!portrait || portrait.size === 0) {
      return failed(this.provider, `The portrait to animate is missing: ${input.portraitPath}`, startedAt);
    }

    const audio = await probeAudio(input.audioPath);
    if (audio.durationSeconds === null || audio.durationSeconds <= 0) {
      return failed(this.provider, 'The narration audio could not be measured; refusing to animate.', startedAt);
    }

    await mkdir(dirname(input.outputPath), { recursive: true });
    const seconds = audio.durationSeconds;

    // Breathing/zoom motion on the still, a live waveform and spectrum driven by the real audio,
    // then the narration itself. Nothing here invents lip movement.
    const filter = [
      // Slow breathing: zoom between 1.00 and 1.04 over the whole clip.
      `[0:v]scale=${PORTRAIT_WIDTH}:${PORTRAIT_HEIGHT}:force_original_aspect_ratio=increase,` +
        `crop=${PORTRAIT_WIDTH}:${PORTRAIT_HEIGHT},` +
        `zoompan=z='1.04+0.04*sin(2*PI*on/(30*${Math.max(seconds, 1).toFixed(2)}))':` +
        `x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${PORTRAIT_WIDTH}x${PORTRAIT_HEIGHT}:fps=30,` +
        `setsar=1[base]`,
      // Audio visualisers, drawn from the narration waveform.
      `[1:a]showwaves=s=${PORTRAIT_WIDTH}x220:mode=cline:colors=0x9FD8FF@0.85:rate=30[w]`,
      `[1:a]showfreqs=s=${PORTRAIT_WIDTH}x120:mode=bar:ascale=log:colors=0x7FB2FF@0.6:rate=30[f]`,
      `[base][w]overlay=0:H-320:shortest=1[b1]`,
      `[b1][f]overlay=0:H-140:shortest=1,format=yuv420p[v]`,
    ].join(';');

    const args = [
      '-y',
      '-hide_banner',
      '-nostdin',
      '-loop',
      '1',
      '-i',
      input.portraitPath,
      '-i',
      input.audioPath,
      '-filter_complex',
      filter,
      '-map',
      '[v]',
      '-map',
      '1:a:0',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      '23',
      '-r',
      '30',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-shortest',
      '-t',
      seconds.toFixed(2),
      input.outputPath,
    ];

    const result = await run(env.FFMPEG_PATH, args, 900_000);
    if (!result.ok) {
      adapterLogger.warn({ err: result.stderr.slice(-800) }, 'presenter animation failed');
      return failed(
        this.provider,
        `Presenter animation failed: ${result.stderr.slice(-400).trim() || 'ffmpeg exited non-zero'}`,
        startedAt,
      );
    }

    const info = await stat(input.outputPath).catch(() => null);
    if (!info || info.size === 0) {
      return failed(this.provider, 'Presenter animation produced an empty file', startedAt);
    }

    return completed(
      this.provider,
      {
        videoPath: input.outputPath,
        hasAudio: true,
        animatedScope: 'upper_body',
        animationMode: 'audio-reactive',
      },
      startedAt,
      {
        model: 'zoompan+showwaves',
        warnings: [
          'The presenter image moves and reacts to the narration, but the mouth is not lip-synced. ' +
            'True lip-sync requires a CUDA model (LivePortrait/MuseTalk).',
        ],
      },
    );
  }
}
