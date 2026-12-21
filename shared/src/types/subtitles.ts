/**
 * Subtitle timing and SRT serialisation.
 *
 * The renderer needs these as runtime values (not just types), so they live in `shared` and
 * are imported by both the backend renderer and the video engine. One implementation only.
 */

export interface SubtitleCue {
  startSeconds: number;
  endSeconds: number;
  text: string;
}

/** Format seconds as an SRT timestamp: `HH:MM:SS,mmm`. */
export function formatSrtTimestamp(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const hours = Math.floor(totalMs / 3_600_000);
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  const pad = (value: number, width = 2): string => String(value).padStart(width, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)},${pad(ms, 3)}`;
}

/**
 * Serialise cues to a valid SRT file body.
 *
 * Cues must already be ordered and non-overlapping; the renderer builds them from the scene
 * timeline, so that holds. Empty text is dropped rather than emitting a blank cue.
 */
export function cuesToSrt(cues: SubtitleCue[]): string {
  const usable = cues.filter((cue) => cue.text.trim().length > 0 && cue.endSeconds > cue.startSeconds);
  return usable
    .map(
      (cue, index) =>
        `${index + 1}\n${formatSrtTimestamp(cue.startSeconds)} --> ${formatSrtTimestamp(cue.endSeconds)}\n${cue.text.trim()}\n`,
    )
    .join('\n');
}
