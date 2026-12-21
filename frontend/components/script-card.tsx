'use client';

import type { ScriptDetail } from '@promoai/shared';
import { Badge } from './badge';
import { formatDate, formatRelativeTime } from '@/lib/cn';

/**
 * Render a stored script. Only ever called with a script that genuinely exists - the panel
 * shows nothing at all when no generation has succeeded.
 */
export function ScriptCard({
  script,
  onEdit,
  onApprove,
  busy,
}: {
  script: ScriptDetail;
  onEdit?: () => void;
  onApprove?: () => void;
  busy?: boolean;
}) {
  const sections: Array<{ label: string; text: string }> = [
    { label: 'Hook', text: script.hook },
    { label: 'Body', text: script.body },
    { label: 'Call to action', text: script.callToAction },
  ];

  return (
    <div className="space-y-4">
      <div className="panel p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={script.isApproved ? 'success' : 'neutral'}>
            {script.isApproved ? 'Approved' : 'Draft'}
          </Badge>
          <Badge>v{script.version}</Badge>
          {script.model ? <Badge>{script.model}</Badge> : null}
          <span className="text-xs text-ink-faint">
            {formatDate(script.createdAt)} · {formatRelativeTime(script.createdAt)}
          </span>
        </div>

        <h3 className="mt-4 font-display text-lg font-semibold text-ink">{script.title}</h3>
        <p className="mt-1 text-xs text-ink-faint">
          {script.durationSeconds !== null
            ? `≈${script.durationSeconds}s spoken · `
            : ''}
          {script.config.durationSeconds}s requested · {script.config.style} ·{' '}
          {script.config.aspectRatio}
          {script.config.platform ? ` · ${script.config.platform}` : ''}
        </p>

        <div className="mt-4 space-y-3">
          {sections.map((section) => (
            <div key={section.label}>
              <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
                {section.label}
              </p>
              <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-ink">
                {section.text || <span className="text-ink-faint">Empty</span>}
              </p>
            </div>
          ))}
        </div>

        {!script.isApproved ? (
          <div className="mt-5 flex items-center gap-2">
            {onEdit ? (
              <button type="button" className="btn-secondary" onClick={onEdit} disabled={busy}>
                Edit
              </button>
            ) : null}
            {onApprove ? (
              <button type="button" className="btn-primary" onClick={onApprove} disabled={busy}>
                Approve script
              </button>
            ) : null}
            <p className="text-xs text-ink-faint">
              A storyboard can only be built from an approved script.
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
