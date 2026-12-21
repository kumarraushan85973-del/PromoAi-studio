'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import type { PaginatedResult, ProjectSummary } from '@promoai/shared';
import { apiFetch } from '@/lib/api';
import { PageHeader } from '@/components/dashboard-shell';
import { ProjectCard } from '@/components/project-card';
import { EmptyState, Skeleton } from '@/components/feedback';
import { Alert } from '@/components/alert';
import { FolderIcon, PlusIcon } from '@/components/icons';
import { cn } from '@/lib/cn';

const STATUS_FILTERS = [
  { value: '', label: 'All' },
  { value: 'DRAFT', label: 'Draft' },
  { value: 'ANALYZED', label: 'Analyzed' },
  { value: 'STORYBOARD_READY', label: 'Storyboard ready' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'ARCHIVED', label: 'Archived' },
];

export default function ProjectLibraryPage() {
  const [items, setItems] = useState<ProjectSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pageSize = 12;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (status) params.set('status', status);
      if (search.trim()) params.set('search', search.trim());
      const result = await apiFetch<PaginatedResult<ProjectSummary>>(`/projects?${params.toString()}`);
      setItems(result.items);
      setTotal(result.total);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load projects');
    } finally {
      setLoading(false);
    }
  }, [page, status, search]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), search ? 300 : 0);
    return () => clearTimeout(timer);
  }, [load, search]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title="Project library"
        description="Everything you have ingested or described."
        actions={
          <Link href="/dashboard/projects/new" className="btn-primary">
            <PlusIcon size={16} />
            New project
          </Link>
        }
      />

      <div className="mb-6 flex flex-wrap items-center gap-3">
        <div className="flex flex-wrap gap-1.5">
          {STATUS_FILTERS.map((filter) => (
            <button
              key={filter.value}
              type="button"
              onClick={() => {
                setStatus(filter.value);
                setPage(1);
              }}
              className={cn(
                'rounded-full border px-3 py-1.5 text-xs font-medium transition-colors',
                status === filter.value
                  ? 'border-primary-500/40 bg-primary-500/15 text-primary-200'
                  : 'border-surface-border bg-canvas-raised text-ink-muted hover:text-ink',
              )}
            >
              {filter.label}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
          placeholder="Search projects…"
          aria-label="Search projects"
          className="field ml-auto max-w-xs"
        />
      </div>

      {error ? (
        <Alert tone="danger" title="Could not load projects">
          {error}
        </Alert>
      ) : null}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-56" />
          ))}
        </div>
      ) : items.length > 0 ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((project, index) => (
              <ProjectCard key={project.id} project={project} index={index} />
            ))}
          </div>
          {totalPages > 1 ? (
            <div className="mt-6 flex items-center justify-between text-sm text-ink-muted">
              <span>
                Page {page} of {totalPages} · {total} projects
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="btn-secondary px-3 py-1.5"
                  onClick={() => setPage((value) => Math.max(1, value - 1))}
                  disabled={page === 1}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="btn-secondary px-3 py-1.5"
                  onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
                  disabled={page >= totalPages}
                >
                  Next
                </button>
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <EmptyState
          icon={<FolderIcon size={28} />}
          title={search || status ? 'No matching projects' : 'Your library is empty'}
          description={
            search || status
              ? 'Try a different search term or clear the status filter.'
              : 'Create a project to begin. You can upload documentation or analyse a GitHub repository once it exists.'
          }
          action={
            <Link href="/dashboard/projects/new" className="btn-primary">
              <PlusIcon size={16} />
              Create project
            </Link>
          }
        />
      )}
    </div>
  );
}
