/**
 * Manual verification script: inspect a real media file with ffprobe.
 * Usage: npx tsx src/inspect-cli.ts ../storage/tmp/probe-test.mp4
 */

import { inspectMedia } from './ffmpeg.js';

async function main(): Promise<void> {
  const target = process.argv[2];
  if (!target) {
    console.error('Usage: tsx src/inspect-cli.ts <path-to-media>');
    process.exitCode = 1;
    return;
  }
  try {
    const info = await inspectMedia(target);
    console.log(JSON.stringify(info, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

void main();
