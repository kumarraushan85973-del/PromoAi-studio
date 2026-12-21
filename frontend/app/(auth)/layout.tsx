'use client';

import Link from 'next/link';
import { SparklesIcon } from '@/components/icons';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-screen flex-col">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-brand-radial" />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-grid-faint bg-grid [mask-image:radial-gradient(60%_50%_at_50%_0%,black,transparent)]"
      />

      <header className="relative z-10 px-6 py-6">
        <Link href="/" className="inline-flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary-500 text-white shadow-glow">
            <SparklesIcon size={18} />
          </span>
          <span className="font-display text-[0.95rem] font-bold tracking-tight">
            PromoAI <span className="text-primary-300">Studio</span>
          </span>
        </Link>
      </header>

      <main id="main" className="relative z-10 flex flex-1 items-center justify-center px-6 pb-16">
        <div className="w-full max-w-md">{children}</div>
      </main>
    </div>
  );
}
