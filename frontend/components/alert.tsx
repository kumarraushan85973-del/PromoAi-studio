'use client';

import { cn } from '@/lib/cn';
import { AlertIcon, CheckIcon, InfoIcon } from './icons';

export function Alert({
  tone = 'info',
  title,
  children,
  className,
}: {
  tone?: 'info' | 'success' | 'warning' | 'danger';
  title?: string;
  children?: React.ReactNode;
  className?: string;
}) {
  const styles = {
    info: {
      wrap: 'border-primary-500/30 bg-primary-500/5 text-ink',
      icon: <InfoIcon className="text-primary-300" size={18} />,
    },
    success: {
      wrap: 'border-success/30 bg-success/5 text-ink',
      icon: <CheckIcon className="text-success" size={18} />,
    },
    warning: {
      wrap: 'border-warning/30 bg-warning/5 text-ink',
      icon: <AlertIcon className="text-warning" size={18} />,
    },
    danger: {
      wrap: 'border-danger/30 bg-danger/5 text-ink',
      icon: <AlertIcon className="text-danger" size={18} />,
    },
  } satisfies Record<string, { wrap: string; icon: React.ReactNode }>;
  const style = styles[tone];
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn('flex items-start gap-3 rounded-xl border p-4 text-sm', style.wrap, className)}
    >
      <span className="mt-0.5 shrink-0">{style.icon}</span>
      <div className="min-w-0">
        {title ? <p className="font-medium">{title}</p> : null}
        {children ? <div className={cn('text-ink-muted', title && 'mt-1')}>{children}</div> : null}
      </div>
    </div>
  );
}
