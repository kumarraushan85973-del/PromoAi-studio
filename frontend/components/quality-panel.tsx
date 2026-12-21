'use client';

import { useState } from 'react';
import type { VideoQualityReport, VideoSummary } from '@promoai/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { Alert } from './alert';
import { Badge } from './badge';
import { Spinner } from './feedback';

const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger'> = {
  PASS: 'success',
  WARN: 'warning',
  FAIL: 'danger',
};

function formatCheckedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString();
}

/**
 * Phase 6 - the measured quality report for a rendered video.
 *
 * Every row is a measurement, not an opinion, and a check that could not be measured is shown as
 * a warning rather than quietly passing. Files rendered before validation existed offer a
 * re-check instead of pretending to have a report.
 */
export function QualityPanel({
  video,
  onValidated,
}: {
  video: VideoSummary;
  onValidated: (updated: VideoSummary) => void;
}) {
  const [quality, setQuality] = useState<VideoQualityReport | null>(video.quality);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function validate() {
    setError(null);
    setBusy(true);
    try {
      const response = await apiFetch<{ video: VideoSummary; quality: VideoQualityReport }>(
        `/projects/${video.projectId}/videos/${video.id}/validate`,
        { method: 'POST', body: {} },
      );
      setQuality(response.quality);
      onValidated(response.video);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'The quality check could not run.');
    } finally {
      setBusy(false);
    }
  }

  if (!quality) {
    return (
      <div className="mt-4 rounded-xl2 border border-dashed border-surface-border px-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-ink-muted">This video has not been quality-checked.</p>
            <p className="mt-1 text-xs text-ink-faint">
              It was rendered before validation existed. Measuring it now reads the stored file with
              ffprobe and reports what is actually there.
            </p>
          </div>
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => void validate()}>
            {busy ? <Spinner /> : null}
            {busy ? 'Checking…' : 'Run quality check'}
          </button>
        </div>
        {error ? (
          <div className="mt-3">
            <Alert tone="danger" title="Quality check failed">
              {error}
            </Alert>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="mt-4 rounded-xl2 border border-surface-border bg-canvas-raised/40 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-medium text-ink">Quality</p>
        <Badge tone={STATUS_TONE[quality.status] ?? 'neutral'}>
          {quality.status === 'PASS' ? 'All checks passed' : quality.status === 'WARN' ? 'Passed with warnings' : 'Failed'}
        </Badge>
        <span className="text-xs text-ink-faint">
          {quality.checks.length} checks · {quality.provider} · {formatCheckedAt(quality.checkedAt)}
        </span>
        <button
          type="button"
          className="btn-secondary ml-auto text-xs"
          disabled={busy}
          onClick={() => void validate()}
        >
          {busy ? <Spinner /> : null}
          {busy ? 'Re-checking…' : 'Re-check'}
        </button>
      </div>

      <ul className="mt-3 space-y-1.5">
        {quality.checks.map((check) => (
          <li key={check.id} className="flex flex-wrap items-baseline gap-2 text-xs">
            <Badge tone={STATUS_TONE[check.status] ?? 'neutral'}>{check.status}</Badge>
            <span className="font-medium text-ink-muted">{check.label}</span>
            <span className="text-ink-faint">{check.detail}</span>
          </li>
        ))}
      </ul>

      {quality.render ? (
        <p className="mt-3 text-xs text-ink-faint">
          Rendered from {quality.render.sceneCount ?? '?'} scene(s)
          {quality.render.transitionSeconds !== null
            ? ` · ${quality.render.transitionSeconds}s transitions`
            : ''}
          {quality.render.subtitles ? ` · subtitles ${quality.render.subtitles}` : ''}
        </p>
      ) : null}

      {error ? (
        <div className="mt-3">
          <Alert tone="danger" title="Quality check failed">
            {error}
          </Alert>
        </div>
      ) : null}
    </div>
  );
}
