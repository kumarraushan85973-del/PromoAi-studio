import { cn } from '@/lib/cn';

export function Badge({
  children,
  tone = 'neutral',
  className,
}: {
  children: React.ReactNode;
  tone?: 'neutral' | 'primary' | 'success' | 'warning' | 'danger';
  className?: string;
}) {
  const tones: Record<string, string> = {
    neutral: 'border-surface-border bg-canvas-raised text-ink-muted',
    primary: 'border-primary-500/40 bg-primary-500/10 text-primary-200',
    success: 'border-success/30 bg-success/10 text-success',
    warning: 'border-warning/30 bg-warning/10 text-warning',
    danger: 'border-danger/30 bg-danger/10 text-danger',
  };
  return <span className={cn('badge', tones[tone], className)}>{children}</span>;
}

/** Maps a project/job status to a readable label and colour tone. */
export function StatusPill({ status }: { status: string }) {
  const map: Record<string, { label: string; tone: 'neutral' | 'primary' | 'success' | 'warning' | 'danger' }> = {
    DRAFT: { label: 'Draft', tone: 'neutral' },
    ANALYZING: { label: 'Analyzing', tone: 'primary' },
    ANALYZED: { label: 'Analyzed', tone: 'primary' },
    SCRIPT_GENERATED: { label: 'Script ready', tone: 'primary' },
    STORYBOARD_READY: { label: 'Storyboard ready', tone: 'primary' },
    PRODUCING: { label: 'Producing', tone: 'warning' },
    COMPLETED: { label: 'Completed', tone: 'success' },
    FAILED: { label: 'Failed', tone: 'danger' },
    ARCHIVED: { label: 'Archived', tone: 'neutral' },
    QUEUED: { label: 'Queued', tone: 'warning' },
    RUNNING: { label: 'Running', tone: 'warning' },
    CANCELLED: { label: 'Cancelled', tone: 'neutral' },
    NOT_CONFIGURED: { label: 'Not configured', tone: 'neutral' },
  };
  const entry = map[status] ?? { label: status, tone: 'neutral' as const };
  return <Badge tone={entry.tone}>{entry.label}</Badge>;
}
