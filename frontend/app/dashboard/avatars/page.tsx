'use client';

import { useEffect, useState } from 'react';
import type { AvatarSummary } from '@promoai/shared';
import { apiFetch } from '@/lib/api';
import { PageHeader } from '@/components/dashboard-shell';
import { EmptyState, Skeleton } from '@/components/feedback';
import { Alert } from '@/components/alert';
import { Badge } from '@/components/badge';
import { UserCircleIcon } from '@/components/icons';
import { formatDate } from '@/lib/cn';

export default function AvatarLibraryPage() {
  const [avatars, setAvatars] = useState<AvatarSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch<AvatarSummary[]>('/avatars')
      .then((result) => {
        if (!cancelled) setAvatars(result);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load presenters');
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
        title="AI presenter library"
        description="Presenter definitions and consent records are stored now. Portrait generation and animation arrive in Phase 4."
      />

      <Alert tone="info" title="Presenter generation is not implemented yet" className="mb-6">
        Presenters you create are stored with a consent record and marked{' '}
        <span className="font-mono text-xs">UNAVAILABLE</span>. No images are generated, and no
        animation is claimed. Full-body animation is not promised at any stage.
      </Alert>

      {error ? (
        <Alert tone="danger" title="Could not load presenters">
          {error}
        </Alert>
      ) : null}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, index) => (
            <Skeleton key={index} className="h-44" />
          ))}
        </div>
      ) : avatars.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {avatars.map((avatar) => (
            <article key={avatar.id} className="panel p-5">
              <div className="flex items-start justify-between">
                <span className="flex size-12 items-center justify-center rounded-full bg-primary-500/15 text-primary-200">
                  <UserCircleIcon size={24} />
                </span>
                <Badge tone="neutral">{avatar.status.replace('_', ' ').toLowerCase()}</Badge>
              </div>
              <h3 className="mt-3 font-display text-base font-semibold">{avatar.name}</h3>
              <p className="mt-1 line-clamp-2 text-sm text-ink-muted">
                {avatar.appearance} · {avatar.outfit}
              </p>
              <p className="mt-2 text-xs text-ink-faint">
                {avatar.gender.toLowerCase()} · created {formatDate(avatar.createdAt)}
              </p>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<UserCircleIcon size={28} />}
          title="No presenters defined"
          description="AI presenter creation is implemented in Phase 4. When it ships, presenters will appear here with their real generation status."
        />
      )}
    </div>
  );
}
