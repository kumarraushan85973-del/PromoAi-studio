'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { PaginatedResult, VideoSummary } from '@promoai/shared';
import { apiFetch, mediaUrl } from '@/lib/api';
import { PageHeader } from '@/components/dashboard-shell';
import { Badge, StatusPill } from '@/components/badge';
import { EmptyState, Skeleton } from '@/components/feedback';
import { Alert } from '@/components/alert';
import { FilmIcon } from '@/components/icons';
import { formatDate } from '@/lib/cn';

const QUALITY_TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = {
  PASS: 'success',
  WARN: 'warning',
  FAIL: 'danger',
};

/** 24s -> "0:24", 95s -> "1:35". Matches how a player labels a clip. */
function formatDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** The stored measurement, or an explicit "not checked" - never an assumed pass. */
function qualityLabel(video: VideoSummary): { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' } {
  if (!video.quality) return { label: 'Not quality-checked', tone: 'neutral' };
  return {
    label: video.quality.status === 'PASS' ? 'Quality: passed' : video.quality.status === 'WARN' ? 'Quality: warnings' : 'Quality: failed',
    tone: QUALITY_TONE[video.quality.status] ?? 'neutral',
  };
}

export default function VideoLibraryPage() {
  const [videos, setVideos] = useState<VideoSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch<PaginatedResult<VideoSummary>>('/videos')
      .then((result) => {
        if (!cancelled) setVideos(result.items);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load videos');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Video library"
        description="Every rendered video, with the quality report measured from the file itself."
      />

      {error ? (
        <Alert tone="danger" title="Could not load videos">
          {error}
        </Alert>
      ) : null}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, index) => (
            <Skeleton key={index} className="h-44" />
          ))}
        </div>
      ) : videos.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {videos.map((video) => (
            <article key={video.id} className="panel overflow-hidden">
              <Link
                href={`/dashboard/projects/${video.projectId}`}
                className="relative flex aspect-video items-center justify-center overflow-hidden bg-canvas-raised text-ink-faint"
                aria-label={`Open ${video.title}`}
              >
                {video.thumbnailUrl ? (
                  // A real frame extracted from the file by the backend. A plain <img> is used
                  // because the URL carries a short-lived token the Next image optimiser would
                  // drop when it fetched the image server-side.
                  <img
                    src={mediaUrl(video.thumbnailUrl)}
                    alt=""
                    className="h-full w-full object-cover"
                    loading="lazy"
                  />
                ) : (
                  <FilmIcon size={28} />
                )}
                {video.durationSeconds ? (
                  <span className="absolute bottom-2 right-2 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[11px] text-white">
                    {formatDuration(video.durationSeconds)}
                  </span>
                ) : null}
              </Link>
              <div className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="line-clamp-1 text-sm font-medium text-ink">{video.title}</h3>
                  <StatusPill status={video.status} />
                </div>
                <p className="mt-1.5 text-xs text-ink-faint">
                  {video.aspectRatio ?? '—'} · {video.width && video.height ? `${video.width}×${video.height} · ` : ''}
                  {formatDate(video.createdAt)}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <Badge tone={qualityLabel(video).tone}>{qualityLabel(video).label}</Badge>
                  {video.warnings.length > 0 ? (
                    <span className="text-xs text-ink-faint">
                      {video.warnings.length} warning{video.warnings.length === 1 ? '' : 's'}
                    </span>
                  ) : null}
                </div>
                <div className="mt-3 flex gap-2">
                  {video.fileUrl ? (
                    <a href={mediaUrl(video.fileUrl, { download: true })} className="btn-secondary flex-1" download>
                      Download MP4
                    </a>
                  ) : null}
                  <Link href={`/dashboard/projects/${video.projectId}`} className="btn-secondary flex-1 text-center">
                    Open project
                  </Link>
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<FilmIcon size={28} />}
          title="No videos yet"
          description="Approved storyboards can be rendered from the project page. Nothing is shown here until a real file exists - no placeholders, no simulated renders."
        />
      )}
    </div>
  );
}
