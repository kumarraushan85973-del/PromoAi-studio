'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { motion } from 'framer-motion';
import { cn, initials } from '@/lib/cn';
import { useAuth } from '@/lib/auth-context';
import {
  FilmIcon,
  FolderIcon,
  HomeIcon,
  LogOutIcon,
  PlusIcon,
  SettingsIcon,
  SparklesIcon,
  UserCircleIcon,
  XIcon,
} from './icons';

const NAV = [
  { href: '/dashboard', label: 'Dashboard', icon: HomeIcon },
  { href: '/dashboard/projects/new', label: 'Create Project', icon: PlusIcon },
  { href: '/dashboard/projects', label: 'Project Library', icon: FolderIcon },
  { href: '/dashboard/videos', label: 'Video Library', icon: FilmIcon },
  { href: '/dashboard/avatars', label: 'AI Presenters', icon: UserCircleIcon },
  { href: '/dashboard/settings', label: 'Settings', icon: SettingsIcon },
] as const;

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const pathname = usePathname();
  const { user, logout } = useAuth();

  return (
    <>
      {/* Mobile scrim */}
      <div
        className={cn(
          'fixed inset-0 z-30 bg-black/60 backdrop-blur-sm transition-opacity lg:hidden',
          open ? 'opacity-100' : 'pointer-events-none opacity-0',
        )}
        onClick={onClose}
        aria-hidden
      />

      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-72 flex-col border-r border-surface-border bg-canvas-raised/95 backdrop-blur-xl transition-transform duration-300 lg:static lg:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
        aria-label="Main navigation"
      >
        <div className="flex h-16 items-center justify-between px-5">
          <Link href="/dashboard" className="flex items-center gap-2.5" onClick={onClose}>
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary-500 text-white shadow-glow">
              <SparklesIcon size={18} />
            </span>
            <span className="font-display text-[0.95rem] font-bold tracking-tight text-ink">
              PromoAI <span className="text-primary-300">Studio</span>
            </span>
          </Link>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-ink-muted hover:bg-surface-hover lg:hidden"
            aria-label="Close navigation"
          >
            <XIcon size={18} />
          </button>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-3">
          <p className="px-2 pb-2 text-[0.68rem] font-semibold uppercase tracking-wider text-ink-faint">
            Workspace
          </p>
          {NAV.map((item) => {
            const active =
              item.href === '/dashboard'
                ? pathname === '/dashboard'
                : pathname?.startsWith(item.href) ?? false;
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onClose}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors',
                  active ? 'text-ink' : 'text-ink-muted hover:bg-surface-hover hover:text-ink',
                )}
              >
                {active ? (
                  <motion.span
                    layoutId="sidebar-active"
                    className="absolute inset-0 rounded-lg border border-primary-500/30 bg-primary-500/10"
                    transition={{ type: 'spring', stiffness: 400, damping: 34 }}
                  />
                ) : null}
                <Icon size={18} className="relative shrink-0" />
                <span className="relative font-medium">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-surface-border p-3">
          <div className="flex items-center gap-3 rounded-lg px-2 py-2">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary-500/15 text-xs font-semibold text-primary-200">
              {user ? initials(user.name) : '?'}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink">{user?.name ?? 'Not signed in'}</p>
              <p className="truncate text-xs text-ink-faint">{user?.email ?? '—'}</p>
            </div>
            {user ? (
              <button
                type="button"
                onClick={logout}
                className="rounded-md p-1.5 text-ink-faint hover:bg-surface-hover hover:text-danger"
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOutIcon size={16} />
              </button>
            ) : null}
          </div>
        </div>
      </aside>
    </>
  );
}
