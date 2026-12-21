'use client';

import { useState } from 'react';
import type { GenerationOutcome, ProjectDetail, VideoSummary } from '@promoai/shared';
import { apiFetch, ApiClientError, mediaUrl } from '@/lib/api';
import { Alert } from './alert';
import { Badge } from './badge';
import { Spinner } from './feedback';
import { Select } from './input';
import { FilmIcon } from './icons';
import { QualityPanel } from './quality-panel';

const TRANSITION_OPTIONS = [
  { value: '0.25', label: 'Quick cross-fade (0.25 s)' },
  { value: '0.5', label: 'Cross-fade (0.5 s)' },
  { value: '1', label: 'Slow cross-fade (1 s)' },
  { value: '0', label: 'Hard cuts (2-frame blend)' },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Phase 5 render controls and playback.
 *
 * The panel is explicit that the output is an FFmpeg composition of the approved storyboard,
 * not AI-generated footage - that distinction matters and is never blurred in the UI.
 */
export function RenderPanel({
  project,
  renderAvailable,
  renderDetailMessage,
  onChanged,
}: {
  project: ProjectDetail;
  renderAvailable: boolean;
  renderDetailMessage: string;
  onChanged: () => void;
}) {
  const [video, setVideo] = useState<VideoSummary | null>(project.latestVideo);
  const [outcome, setOutcome] = useState<GenerationOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [transitionSeconds, setTransitionSeconds] = useState('0.5');

  const storyboard = project.latestStoryboard;
  const storyboardApproved = storyboard?.isApproved === true;
  const narration = project.latestNarration;

  async function render() {
    setError(null);
    setOutcome(null);
    setBusy(true);
    try {
      const response = await apiFetch<{ video: VideoSummary | null; outcome: GenerationOutcome }>(
        `/projects/${project.id}/videos`,
        { method: 'POST', body: { transitionSeconds: Number(transitionSeconds) } },
      );
      setOutcome(response.outcome);
      if (response.video) {
        setVideo(response.video);
        onChanged();
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'The render request failed.');
    } finally {
      setBusy(false);
    }
  }

  const canRender = renderAvailable && storyboardApproved && !busy;

  return (
    <div className="space-y-4">
      {!renderAvailable ? (
        <Alert tone="warning" title="The video engine is unavailable">
          {renderDetailMessage}
        </Alert>
      ) : null}

      {renderAvailable && !storyboardApproved ? (
        <Alert tone="info" title="Approve a storyboard first">
          Rendering builds the video from the approved storyboard. Nothing unapproved is rendered.
        </Alert>
      ) : null}

      {error ? (
        <Alert tone="danger" title="Render failed">
          {error}
        </Alert>
      ) : null}

      {outcome && !outcome.succeeded ? (
        <Alert
          tone={outcome.status === 'not_configured' ? 'warning' : 'danger'}
          title="No video was produced"
        >
          {outcome.reason}
          {outcome.remedy ? <span className="mt-1 block text-xs">{outcome.remedy}</span> : null}
        </Alert>
      ) : null}

      <div className="panel space-y-3 p-5">
        <p className="text-sm text-ink-muted">
          Renders the approved storyboard into an MP4: each scene becomes a generated title card,
          joined with cross-fades and muxed with {narration ? 'the measured narration' : 'no narration'}.
        </p>
        <p className="text-xs text-ink-faint">
          The scene dialogue is burned in as subtitles. This is a deterministic FFmpeg composition,
          not AI-generated footage: generative video models need a CUDA GPU and are reported as
          unavailable rather than faked.
        </p>
        <Select
          label="Scene transitions"
          name="transitionSeconds"
          value={transitionSeconds}
          onChange={(event) => setTransitionSeconds(event.target.value)}
          options={TRANSITION_OPTIONS}
          hint="Cross-fades shorten the timeline slightly; the storyboard's own transition notes choose the style."
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-ink-faint">
            {storyboard ? `${storyboard.scenes.length} scenes · ≈${storyboard.totalDurationSeconds}s` : 'No storyboard yet'}
            {narration ? ` · narration ${narration.durationSeconds.toFixed(1)}s` : ''}
          </p>
          <button type="button" className="btn-primary" disabled={!canRender} onClick={() => void render()}>
            {busy ? <Spinner /> : <FilmIcon size={16} />}
            {busy ? 'Rendering…' : video ? 'Re-render video' : 'Render video'}
          </button>
        </div>
      </div>

      {video ? (
        <div className="panel p-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="success">Rendered</Badge>
            <Badge>{video.provider}</Badge>
            {video.aspectRatio ? <Badge>{video.aspectRatio}</Badge> : null}
            {video.durationSeconds !== null ? (
              <span className="text-xs text-ink-faint">{video.durationSeconds.toFixed(2)}s</span>
            ) : null}
            {video.width && video.height ? (
              <span className="text-xs text-ink-faint">
                {video.width}×{video.height}
              </span>
            ) : null}
            <span className="text-xs text-ink-faint">{formatBytes(video.sizeBytes)}</span>
          </div>

          {video.warnings.length > 0 ? (
            <div className="mt-3">
              <Alert tone="warning" title="Render warnings">
                <ul className="list-disc space-y-1 pl-4">
                  {video.warnings.map((warning, index) => (
                    <li key={index}>{warning}</li>
                  ))}
                </ul>
              </Alert>
            </div>
          ) : null}

          <video
            className="mt-4 w-full rounded-lg border border-surface-border bg-black"
            controls
            preload="metadata"
            poster={video.thumbnailUrl ? mediaUrl(video.thumbnailUrl) : undefined}
            src={mediaUrl(video.fileUrl)}
          >
            Your browser cannot play this video file.
          </video>

          <a className="btn-secondary mt-3 inline-block" href={mediaUrl(video.fileUrl, { download: true })} download>
            Download MP4
          </a>

          <QualityPanel
            video={video}
            onValidated={(updated) => {
              setVideo(updated);
              onChanged();
            }}
          />
        </div>
      ) : (
        <p className="rounded-xl2 border border-dashed border-surface-border bg-canvas-raised/40 px-5 py-8 text-center text-sm text-ink-muted">
          No video has been rendered for this project. Nothing is shown until a real file exists.
        </p>
      )}
    </div>
  );
}
