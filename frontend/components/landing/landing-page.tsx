'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import {
  ArrowRightIcon,
  DocumentIcon,
  FilmIcon,
  GithubIcon,
  SparklesIcon,
  UserCircleIcon,
} from '@/components/icons';
import { PipelineStatus } from './pipeline-status';

const fadeUp = {
  hidden: { opacity: 0, y: 16 },
  show: (index: number) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.5, delay: index * 0.08, ease: [0.16, 1, 0.3, 1] as const },
  }),
};

const STEPS = [
  {
    icon: GithubIcon,
    title: 'Ingest your project',
    body: 'Connect a GitHub repository, upload PDF, DOCX, Markdown or ZIP files, or simply describe what you built.',
    phase: 'Phase 2',
  },
  {
    icon: DocumentIcon,
    title: 'Understand the product',
    body: 'A local LLM extracts purpose, features, architecture and audience — grounded in your own material.',
    phase: 'Phase 2',
  }, {
    icon: SparklesIcon,
    title: 'Write the story',
    body: 'Generate a marketing script and a scene-by-scene storyboard you can edit and approve.',
    phase: 'Phase 3',
  },
  {
    icon: UserCircleIcon,
    title: 'Cast a presenter',
    body: 'Pick a realistic AI presenter, generate narration and lip-synchronised presenter footage.',
    phase: 'Phase 4',
  },
  {
    icon: FilmIcon,
    title: 'Render the video',
    body: 'The video engine assembles scenes, audio and subtitles into a finished MP4.',
    phase: 'Phase 5',
  },
];

export function LandingPage() {
  return (
    <div className="relative min-h-screen overflow-hidden">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-brand-radial" />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-grid-faint bg-grid [mask-image:radial-gradient(70%_50%_at_50%_0%,black,transparent)]"
      />

      {/* Nav */}
      <header className="relative z-10 mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary-500 text-white shadow-glow">
            <SparklesIcon size={18} />
          </span>
          <span className="font-display text-[0.95rem] font-bold tracking-tight">
            PromoAI <span className="text-primary-300">Studio</span>
          </span>
        </div>
        <nav className="flex items-center gap-2">
          <Link href="/login" className="btn-ghost">
            Sign in
          </Link>
          <Link href="/register" className="btn-primary">
            Get started
          </Link>
        </nav>
      </header>

      {/* Hero */}
      <section className="relative z-10 mx-auto max-w-6xl px-6 pb-16 pt-12 lg:pt-20">
        <motion.div initial="hidden" animate="show" className="max-w-3xl">
          <motion.p
            variants={fadeUp}
            custom={0}
            className="mb-5 inline-flex items-center gap-2 rounded-full border border-surface-border bg-canvas-raised px-3 py-1 text-xs text-ink-muted"
          >
            <span className="size-1.5 rounded-full bg-accent-400" aria-hidden />
            Self-hosted · open-model first · no paid API required
          </motion.p>

          <motion.h1
            variants={fadeUp}
            custom={1}
            className="font-display text-display-xl font-extrabold text-ink"
          >
            Turn your project into a
            <span className="bg-gradient-to-r from-primary-300 via-primary-200 to-accent-300 bg-clip-text text-transparent">
              {' '}
              presenter-led video
            </span>
            .
          </motion.h1>

          <motion.p variants={fadeUp} custom={2} className="mt-6 max-w-2xl text-lg text-ink-muted">
            PromoAI Studio reads your documentation or repository, explains your product in plain
            language, writes the marketing script and storyboard, then renders the scenes — all on
            your own hardware, with every AI engine replaceable.
          </motion.p>

          <motion.div variants={fadeUp} custom={3} className="mt-9 flex flex-wrap items-center gap-3">
            <Link href="/register" className="btn-primary px-5 py-3 text-[0.95rem]">
              Create your workspace
              <ArrowRightIcon size={18} />
            </Link>
            <Link href="/login" className="btn-secondary px-5 py-3 text-[0.95rem]">
              Sign in
            </Link>
          </motion.div>
        </motion.div>
      </section>

      {/* Live pipeline status */}
      <section className="relative z-10 mx-auto max-w-6xl px-6 pb-20">
        <PipelineStatus />
      </section>

      {/* How it works */}
      <section className="relative z-10 mx-auto max-w-6xl px-6 pb-24">
        <h2 className="font-display text-display-md font-bold tracking-tight">How it works</h2>
        <p className="mt-2 max-w-xl text-sm text-ink-muted">
          Each stage is an independent, replaceable engine. Stages that are not implemented yet are
          labelled here and reported honestly inside the app.
        </p>

        <div className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {STEPS.map((step, index) => {
            const Icon = step.icon;
            return (
              <motion.div
                key={step.title}
                initial="hidden"
                whileInView="show"
                viewport={{ once: true, margin: '-60px' }}
                variants={fadeUp}
                custom={index}
                className="panel p-5"
              >
                <div className="flex items-center justify-between">
                  <span className="flex size-10 items-center justify-center rounded-lg border border-surface-border bg-canvas-raised text-primary-300">
                    <Icon size={18} />
                  </span>
                  <span className="badge border-surface-border bg-canvas-raised text-ink-faint">
                    {step.phase}
                  </span>
                </div>
                <h3 className="mt-4 font-display text-base font-semibold">{step.title}</h3>
                <p className="mt-1.5 text-sm text-ink-muted">{step.body}</p>
              </motion.div>
            );
          })}
        </div>
      </section>

      <footer className="relative z-10 border-t border-surface-border/70 px-6 py-8">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 text-xs text-ink-faint">
          <p>© {new Date().getFullYear()} PromoAI Studio — Transform Your Projects Into Professional Videos With AI.</p>
          <p>Phase 4: ingestion, understanding, scripts, storyboards and voice narration. Presenter video needs a CUDA GPU; the video engine is not yet implemented.</p>
        </div>
      </footer>
    </div>
  );
}
