/**
 * Phase 6 - measured video quality validation.
 *
 * Every field here is derived from what FFprobe/FFmpeg actually measured on the produced file,
 * or from records written when it was rendered. Nothing is estimated: a check that could not be
 * measured is reported as such instead of being assumed to pass.
 */

export const QualityStatus = {
  PASS: 'PASS',
  WARN: 'WARN',
  FAIL: 'FAIL',
} as const;
export type QualityStatus = (typeof QualityStatus)[keyof typeof QualityStatus];

export interface QualityCheck {
  /** Stable identifier, e.g. `resolution`, `duration`, `audio`. */
  id: string;
  label: string;
  status: QualityStatus;
  /** The measured fact, in words, e.g. `1920x1080 (expected 1920x1080)`. */
  detail: string;
  /** Raw numbers behind the verdict, when they exist. */
  measured?: Record<string, number | string | boolean | null>;
}

export interface VideoQualityReport {
  /** Worst status of any check: one FAIL fails the report, one WARN warns it. */
  status: QualityStatus;
  /** ISO timestamp of the measurement. */
  checkedAt: string;
  /** Which tools produced the numbers, e.g. `ffprobe+ffmpeg`. */
  provider: string;
  checks: QualityCheck[];
  /** Non-passing checks restated as sentences, so the UI and API can surface them directly. */
  warnings: string[];
  /** Render-time facts that cannot be re-measured from the file, recorded rather than guessed. */
  render?: {
    sceneCount: number | null;
    hasAudio: boolean;
    subtitles: string | null;
    transitionSeconds: number | null;
    /**
     * The timeline length the renderer aimed for, after fitting the scenes to the narration.
     * Recorded because it cannot be re-derived from the storyboard once scenes have been scaled.
     */
    plannedDurationSeconds?: number | null;
    /** Measured narration length used for that fit. */
    narrationSeconds?: number | null;
  };
}
