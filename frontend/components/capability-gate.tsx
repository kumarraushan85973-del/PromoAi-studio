import { cn } from '@/lib/cn';
import type { HealthState } from '@promoai/shared';

/** A button that is disabled until the underlying capability exists, with an honest reason. */
export function CapabilityGate({
  available,
  reason,
  children,
  className,
}: {
  available: boolean;
  reason: string;
  children?: React.ReactNode;
  className?: string;
}) {
  if (available) return <>{children}</>;
  return (
    <div
      className={cn(
        'flex items-start gap-3 rounded-xl border border-warning/30 bg-warning/5 p-4 text-sm',
        className,
      )}
      role="status"
    >
      <span aria-hidden className="mt-0.5 text-warning">
        ⚠
      </span>
      <div>
        <p className="font-medium text-ink">Not available yet</p>
        <p className="mt-1 text-ink-muted">{reason}</p>
      </div>
    </div>
  );
}

const STATE_STYLES: Record<HealthState, { dot: string; label: string; text: string }> = {
  ok: { dot: 'bg-success', label: 'Operational', text: 'text-success' },
  degraded: { dot: 'bg-warning', label: 'Degraded', text: 'text-warning' },
  unavailable: { dot: 'bg-danger', label: 'Unavailable', text: 'text-danger' },
  not_configured: { dot: 'bg-ink-faint', label: 'Not configured', text: 'text-ink-faint' },
};

export function StatusBadge({ state, className }: { state: HealthState; className?: string }) {
  const style = STATE_STYLES[state] ?? STATE_STYLES.not_configured;
  return (
    <span className={cn('badge border-surface-border bg-canvas-raised', style.text, className)}>
      <span className={cn('size-1.5 rounded-full', style.dot)} aria-hidden />
      {style.label}
    </span>
  );
}

export function stateLabel(state: HealthState): string {
  return STATE_STYLES[state]?.label ?? 'Unknown';
}
