'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import { useAuth } from '@/lib/auth-context';
import { useCapabilities, useDashboardStats } from '@/lib/hooks';
import { PageHeader } from '@/components/dashboard-shell';
import { ProjectCard } from '@/components/project-card';
import { EmptyState, Skeleton } from '@/components/feedback';
import { Alert } from '@/components/alert';
import { StatusPill } from '@/components/badge';
import { ArrowRightIcon, FilmIcon, FolderIcon, PlusIcon, SparklesIcon } from '@/components/icons';
import { cn, formatBytes, formatRelativeTime } from '@/lib/cn';

const CAPABILITY_LABELS: Record<string, string> = {
  projectUnderstanding: 'Project understanding',
  scriptGeneration: 'Marketing scripts',
  storyboardGeneration: 'Storyboards',
  avatarGeneration: 'AI presenters',
  voiceGeneration: 'Voice narration',
  videoGeneration: 'Video rendering',
  documentAnalysis: 'Document analysis',
  githubAnalysis: 'GitHub analysis',
  backgroundJobs: 'Background jobs',
};

export default function DashboardPage() {
  const { user } = useAuth();
  const stats = useDashboardStats(Boolean(user));
  const capabilities = useCapabilities();

  const data = stats.data;

  return (
    <div className="mx-auto max-w-7xl">
      <PageHeader
        title={`Welcome back${user ? `, ${user.name.split(' ')[0]}` : ''}`}
        description="Your projects, renders and engine availability at a glance."
        actions={
          <Link href="/dashboard/projects/new" className="btn-primary">
            <PlusIcon size={16} />
            New project
          </Link>
        }
      />

      {stats.error ? (
        <Alert tone="warning" title="Could not load statistics">
          {stats.error}
        </Alert>
      ) : null}

      {/* Stat tiles */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Projects', value: data?.projects.total, icon: FolderIcon, href: '/dashboard/projects' },
          { label: 'Videos', value: data?.videos.total, icon: FilmIcon, href: '/dashboard/videos' },
          { label: 'Presenters', value: data?.avatars.total, icon: SparklesIcon, href: '/dashboard/avatars' },
          {
            label: 'Storage used',
            value: data ? formatBytes(data.storage.usedBytes) : undefined,
            icon: FolderIcon,
            href: '/dashboard/settings',
          },
        ].map((tile, index) => {
          const Icon = tile.icon;
          return (
            <motion.div
              key={tile.label}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.05, duration: 0.3 }}
            >
              <Link href={tile.href} className="panel block p-5 transition-colors hover:border-primary-500/40">
                <div className="flex items-center justify-between">
                  <span className="text-xs uppercase tracking-wide text-ink-faint">{tile.label}</span>
                  <Icon size={16} className="text-primary-300" />
                </div>
                <div className="mt-3 font-display text-2xl font-bold text-ink">
                  {stats.loading ? <Skeleton className="h-7 w-12" /> : (tile.value ?? 0)}
                </div>
              </Link>
            </motion.div>
          );
        })}
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-3">
        {/* Recent projects */}
        <section className="lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold">Recent projects</h2>
            <Link href="/dashboard/projects" className="inline-flex items-center gap-1 text-sm text-primary-300 hover:text-primary-200">
              View all <ArrowRightIcon size={14} />
            </Link>
          </div>

          {stats.loading ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Skeleton className="h-52" />
              <Skeleton className="h-52" />
            </div>
          ) : data && data.recentProjects.length > 0 ? (
            <div className="grid gap-4 sm:grid-cols-2">
              {data.recentProjects.map((project, index) => (
                <ProjectCard key={project.id} project={project} index={index} />
              ))}
            </div>
          ) : (
            <EmptyState
              icon={<FolderIcon size={28} />}
              title="No projects yet"
              description="Create your first project to start the pipeline. Upload documentation or describe your product."
              action={
                <Link href="/dashboard/projects/new" className="btn-primary">
                  <PlusIcon size={16} />
                  Create project
                </Link>
              }
            />
          )}

          {/* Recent videos */}
          <div className="mt-8">
            <h2 className="mb-4 font-display text-lg font-semibold">Recent videos</h2>
            {stats.loading ? (
              <Skeleton className="h-24" />
            ) : data && data.recentVideos.length > 0 ? (
              <ul className="panel divide-y divide-surface-border">
                {data.recentVideos.map((video) => (
                  <li key={video.id} className="flex items-center justify-between gap-3 px-5 py-3.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink">{video.title}</p>
                      <p className="text-xs text-ink-faint">{formatRelativeTime(video.createdAt)}</p>
                    </div>
                    <StatusPill status={video.status} />
                  </li>
                ))}
              </ul>
            ) : (
              <div className="rounded-xl2 border border-dashed border-surface-border bg-canvas-raised/40 px-5 py-8 text-center">
                <p className="text-sm text-ink-muted">
                  No videos rendered yet. Video generation arrives in Phase 5 — this app will not show
                  placeholder renders.
                </p>
              </div>
            )}
          </div>
        </section>

        {/* Engine availability */}
        <section>
          <h2 className="mb-4 font-display text-lg font-semibold">Engine availability</h2>
          <div className="panel divide-y divide-surface-border">
            {capabilities.loading ? (
              <div className="space-y-3 p-5">
                {Array.from({ length: 6 }).map((_, index) => (
                  <Skeleton key={index} className="h-8" />
                ))}
              </div>
            ) : capabilities.error ? (
              <div className="p-5 text-sm text-ink-muted">{capabilities.error}</div>
            ) : (
              Object.entries(capabilities.data?.capabilities ?? {}).map(([key, capability]) => (
                <div key={key} className="px-5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm text-ink">{CAPABILITY_LABELS[key] ?? key}</span>
                    <span
                      className={cn(
                        'inline-flex items-center gap-1.5 text-[0.7rem] font-medium',
                        capability.available ? 'text-success' : 'text-ink-faint',
                      )}
                    >
                      <span
                        className={cn('size-1.5 rounded-full', capability.available ? 'bg-success' : 'bg-ink-faint')}
                        aria-hidden
                      />
                      {capability.available ? 'Ready' : 'Unavailable'}
                    </span>
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-xs text-ink-faint" title={capability.detail}>
                    {capability.detail}
                  </p>
                </div>
              ))
            )}
          </div>
          <p className="mt-3 text-xs text-ink-faint">
            Execution mode:{' '}
            <span className="font-mono text-ink-muted">{capabilities.data?.executionMode ?? '…'}</span>
          </p>
        </section>
      </div>
    </div>
  );
}
