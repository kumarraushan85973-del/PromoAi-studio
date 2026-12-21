/**
 * `npm run doctor` (inside video-engine) - real capability check of the media toolchain.
 * Prints exactly what is available; exits non-zero if a required tool is missing.
 */

import { inspectFfmpeg, inspectFfprobe } from './ffmpeg.js';

async function main(): Promise<void> {
  const results: Array<{ label: string; ok: boolean; detail: string }> = [];

  try {
    const ffmpeg = await inspectFfmpeg();
    results.push({
      label: `ffmpeg ${ffmpeg.version ?? ''}`.trim(),
      ok: true,
      detail: ffmpeg.detail,
    });
    const requiredEncoders = ['libx264', 'aac'];
    const requiredFilters = ['subtitles', 'scale', 'amix', 'concat'];
    const missingEncoders = requiredEncoders.filter((name) => !ffmpeg.encoders.includes(name));
    const missingFilters = requiredFilters.filter((name) => !ffmpeg.filters.includes(name));
    results.push({
      label: 'ffmpeg encoders',
      ok: missingEncoders.length === 0,
      detail: missingEncoders.length === 0 ? `present: ${requiredEncoders.join(', ')}` : `missing: ${missingEncoders.join(', ')}`,
    });
    results.push({
      label: 'ffmpeg filters',
      ok: missingFilters.length === 0,
      detail: missingFilters.length === 0 ? `present: ${requiredFilters.join(', ')}` : `missing: ${missingFilters.join(', ')}`,
    });
  } catch (error) {
    results.push({ label: 'ffmpeg', ok: false, detail: error instanceof Error ? error.message : String(error) });
  }

  try {
    const ffprobe = await inspectFfprobe();
    results.push({ label: `ffprobe ${ffprobe.version ?? ''}`.trim(), ok: true, detail: ffprobe.detail });
  } catch (error) {
    results.push({ label: 'ffprobe', ok: false, detail: error instanceof Error ? error.message : String(error) });
  }

  for (const result of results) {
    console.log(`${result.ok ? 'OK  ' : 'FAIL'}  ${result.label}  ${result.detail ? `- ${result.detail}` : ''}`);
  }

  if (results.some((result) => !result.ok)) {
    console.error('\nThe media toolchain is incomplete. Install FFmpeg with libx264 and libass.');
    process.exitCode = 1;
  } else {
    console.log('\nMedia toolchain is fully available.');
  }
}

void main();
