/**
 * One-off: prove the portrait's geometry, not just that a file exists. Samples the rendered PNG
 * at the head, the eyes, the mouth, the shoulders and the corner, and prints each pixel.
 * Deleted after the run.
 */
import { join, resolve } from 'node:path';

process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
const { loadEnv } = await import('./src/config/env.js');
loadEnv();
const { CpuPresenterGenerator, paletteFor, PORTRAIT_WIDTH, PORTRAIT_HEIGHT } = await import('./src/ai/adapters/presenter-cpu.js');
const { runTool } = await import('./src/services/video-quality.service.js');
const { getEnv } = await import('./src/config/env.js');

const spec = {
  gender: 'female' as const,
  appearance: 'Professional, mid-30s, dark hair',
  outfit: 'Navy blazer',
  background: 'Modern studio',
};

console.log('PALETTE', JSON.stringify(paletteFor(spec)));

const outDir = resolve('storage/tmp/verify-portrait');
const engine = new CpuPresenterGenerator();
const portrait = await engine.generatePortrait({ spec, outputPath: join(outDir, 'p.png') });
const path = portrait.output!.imagePath;

/** Read the RGB of one pixel by cropping a 1x1 region and taking the first frame's raw bytes. */
async function pixelAt(x: number, y: number): Promise<string> {
  const r = await runTool(getEnv().FFMPEG_PATH, [
    '-hide_banner', '-nostdin', '-i', path,
    '-vf', `crop=1:1:${x}:${y}`,
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
  ]);
  // raw bytes arrive on stdout as binary; the runner decodes as utf8, so use signalstats instead.
  const s = await runTool(getEnv().FFMPEG_PATH, [
    '-hide_banner', '-nostdin', '-i', path,
    '-vf', `crop=1:1:${x}:${y},signalstats,metadata=print:file=-`,
    '-f', 'null', '-',
  ]);
  const pick = (key: string) => new RegExp(`${key}=([\\d.]+)`).exec(s.stdout)?.[1] ?? '?';
  void r;
  return `Y=${pick('lavfi.signalstats.YAVG')} U=${pick('lavfi.signalstats.UAVG')} V=${pick('lavfi.signalstats.VAVG')}`;
}

const at = (fx: number, fy: number) =>
  pixelAt(Math.round(fx * PORTRAIT_WIDTH), Math.round(fy * PORTRAIT_HEIGHT));

console.log('CORNER   (backdrop)   ', await at(0.04, 0.05));
console.log('FOREHEAD (skin)      ', await at(0.5, 0.24));
console.log('LEFT_EYE             ', await at(0.442, 0.315));
console.log('CHEEK    (skin)      ', await at(0.35, 0.36));
console.log('MOUTH                ', await at(0.5, 0.412));
console.log('SHOULDER (clothing)  ', await at(0.5, 0.9));
console.log('HAIR     (above head)', await at(0.5, 0.14));
