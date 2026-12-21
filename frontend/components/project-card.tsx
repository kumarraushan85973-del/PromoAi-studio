'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import type { ProjectSummary } from '@promoai/shared';
import { StatusPill } from './badge';
import { FolderIcon } from './icons';
import { formatRelativeTime } from '@/lib/cn';

export function ProjectCard({ project, index = 0 }: { project: ProjectSummary; index?: number }) {
  return (
    <motion.article
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay: Math.min(index * 0.05, 0.3), ease: [0.16, 1, 0.3, 1] }}
      className="group relative overflow-hidden rounded-xl2 border border-surface-border bg-surface/70 p-5 shadow-card transition-colors hover:border-primary-500/40"
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 -top-24 h-40 bg-brand-radial opacity-0 transition-opacity duration-300 group-hover:opacity-100"
      />
      <div className="relative flex items-start justify-between gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-surface-border bg-canvas-raised text-primary-300">
          <FolderIcon size={18} />
        </div>
        <StatusPill status={project.status} />
      </div>

      <h3 className="relative mt-4 line-clamp-1 font-display text-base font-semibold text-ink">
        <Link href={`/dashboard/projects/${project.id}`} className="hover:text-primary-200">
          {project.name}
          <span className="absolute inset-0" aria-hidden />
        </Link>
      </h3>
      <p className="relative mt-1.5 line-clamp-2 min-h-[2.5rem] text-sm text-ink-muted">
        {project.description ?? 'No description yet.'}
      </p>

      <dl className="relative mt-4 grid grid-cols-3 gap-2 border-t border-surface-border pt-3 text-center">
        {[
          { label: 'Files', value: project.counts.files },
          { label: 'Scripts', value: project.counts.scripts },
          { label: 'Videos', value: project.counts.videos },
        ].map((stat) => (
          <div key={stat.label}>
            <dt className="text-[0.7rem] uppercase tracking-wide text-ink-faint">{stat.label}</dt>
            <dd className="font-mono text-sm text-ink">{stat.value}</dd>
          </div>
        ))}
      </dl>

      <p className="relative mt-3 text-xs text-ink-faint">Updated {formatRelativeTime(project.updatedAt)}</p>
    </motion.article>
  );
}
