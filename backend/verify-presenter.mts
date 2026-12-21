/**
 * One-off: prove the CPU presenter engine really renders a portrait and a presenter video.
 * Deleted after the run.
 */
import { readdir, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
const { loadEnv } = await import('./src/config/env.js');
loadEnv();
const { CpuPresenterGenerator, paletteFor, portraitFilter } = await import('./src/ai/adapters/presenter-cpu.js');
const { runTool } = await import('./src/services/video-quality.service.js');
const { getEnv } = await import('./src/config/env.js');

const spec = {
  gender: 'female' as const,
  appearance: 'Professional, mid-30s, dark hair, warm',
  outfit: 'Navy blazer',
  background: 'Modern studio',
};

console.log('PALETTE', JSON.stringify(paletteFor(spec)));
console.log('FILTER_HEAD', portraitFilter(spec).slice(0, 160));

const outDir = resolve('storage/tmp/verify-presenter');
await rm(outDir, { recursive: true, force: true });

const engine = new CpuPresenterGenerator();
console.log('HEALTH', JSON.stringify(await engine.health()));

const portrait = await engine.generatePortrait({
  spec,
  outputPath: join(outDir, 'portrait.png'),
});
console.log('PORTRAIT', JSON.stringify({ status: portrait.status, provider: portrait.provider, ...(portrait.output ?? {}), reason: portrait.reason, warnings: portrait.warnings }));

// Is it a real image with the expected dimensions, or a black rectangle?
const info = await runTool(getEnv().FFPROBE_PATH, [
  '-v', 'error', '-show_entries', 'stream=width,height,codec_name,pix_fmt',
  '-of', 'default=noprint_wrappers=1', join(outDir, 'portrait.png'),
]);
console.log('PORTRAIT_PROBE', info.stdout.trim().replace(/\n/g, ' '));

// Signalstats proves pixels actually differ (a flat black frame would report stddev 0).
const stats = await runTool(getEnv().FFMPEG_PATH, [
  '-hide_banner', '-nostdin', '-i', join(outDir, 'portrait.png'),
  '-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-',
  '-f', 'null', '-',
]);
console.log('PORTRAIT_STATS', (stats.stdout + stats.stderr).split('\n').filter((l) => l.includes('YAVG')).join(' '));

// A short narration to animate against.
const narrationPath = join(outDir, 'narration.wav');
await runTool(getEnv().FFMPEG_PATH, [
  '-y', '-hide_banner', '-f', 'lavfi', '-i', 'sine=frequency=210:duration=6:sample_rate=22050',
  '-c:a', 'pcm_s16le', narrationPath,
]);

const animated = await engine.animate({ portraitPath: join(outDir, 'portrait.png'), audioPath: narrationPath, outputPath: join(outDir, 'presenter.mp4') });
console.log('ANIMATE', JSON.stringify({ status: animated.status, provider: animated.provider, output: animated.output, reason: animated.reason }));

const probe = await runTool(getEnv().FFPROBE_PATH, [
  '-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,duration',
  '-of', 'default=noprint_wrappers=1', join(outDir, 'presenter.mp4'),
]);
console.log('VIDEO_PROBE', probe.stdout.trim().replace(/\n/g, ' | '));

// The overlay must actually move: compare first and last frame hashes.
const hashOf = async (ss: string) => {
  const r = await runTool(getEnv().FFMPEG_PATH, ['-hide_banner', '-nostdin', '-ss', ss, '-i', join(outDir, 'presenter.mp4'), '-frames:v', '1', '-f', 'md5', '-']);
  return r.stdout.trim();
};
const first = await hashOf('0.1');
const last = await hashOf('5.5');
console.log('MOTION', JSON.stringify({ first, last, different: first !== last }));
console.log('SIZE', JSON.stringify({ portrait: (await stat(join(outDir, 'portrait.png'))).size, video: (await stat(join(outDir, 'presenter.mp4'))).size }));
console.log('FILES', JSON.stringify(await readdir(outDir)));
