'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { Sidebar } from './sidebar';
import { MenuIcon, SparklesIcon } from './icons';
import { Spinner } from './feedback';

/** Client shell that guards the dashboard and renders the sidebar + top bar. */
export function DashboardShell({ children }: { children: React.ReactNode }) {
  const { status, user } = useAuth();
  const [navOpen, setNavOpen] = useState(false);
  const router = useRouter();

  // Redirect in an effect: navigating during render triggers a React warning.
  useEffect(() => {
    if (status === 'anonymous') router.replace('/login');
  }, [status, router]);

  if (status === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center gap-3 text-ink-muted">
        <Spinner />
        <span className="text-sm">Loading your workspace…</span>
      </div>
    );
  }

  if (status === 'anonymous' || !user) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 text-center">
        <p className="text-sm text-ink-muted">Your session has ended. Redirecting…</p>
        <a href="/login" className="btn-primary">
          Sign in again
        </a>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen">
      <Sidebar open={navOpen} onClose={() => setNavOpen(false)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-surface-border bg-canvas/80 px-4 backdrop-blur-xl lg:px-8">
          <button
            type="button"
            onClick={() => setNavOpen(true)}
            className="rounded-lg p-2 text-ink-muted hover:bg-surface-hover lg:hidden"
            aria-label="Open navigation"
          >
            <MenuIcon size={20} />
          </button>
          <div className="flex items-center gap-2 lg:hidden">
            <SparklesIcon size={16} className="text-primary-300" />
            <span className="font-display text-sm font-semibold">PromoAI</span>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden rounded-full border border-surface-border bg-canvas-raised px-3 py-1 text-xs text-ink-muted sm:inline">
              Phase 4 · Narration &amp; presenter
            </span>
          </div>
        </header>
        <main id="main" className="flex-1 px-4 py-6 lg:px-8 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}

/** Page heading used by every dashboard page. */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-display text-display-md font-bold tracking-tight text-ink">{title}</h1>
        {description ? <p className="mt-1.5 max-w-2xl text-sm text-ink-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  );
}
