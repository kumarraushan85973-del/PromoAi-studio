'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import type { ProjectDetail } from '@promoai/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { PageHeader } from '@/components/dashboard-shell';
import { Badge, StatusPill } from '@/components/badge';
import { Alert } from '@/components/alert';
import { Skeleton } from '@/components/feedback';
import { AnalysisPanel } from '@/components/analysis-panel';
import { ScriptPanel } from '@/components/script-panel';
import { NarrationPanel } from '@/components/narration-panel';
import { RenderPanel } from '@/components/render-panel';
import { UploadPanel } from '@/components/upload-panel';
import { useCapabilities } from '@/lib/hooks';
import { SparklesIcon } from '@/components/icons';

export default function ProjectDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const capabilities = useCapabilities();
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setProject(await apiFetch<ProjectDetail>(`/projects/${params.id}`));
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load project');
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleDelete() {
    if (!project) return;
    if (!window.confirm(`Archive “${project.name}”? It will disappear from the library.`)) return;
    setDeleting(true);
    try {
      await apiFetch<void>(`/projects/${project.id}`, { method: 'DELETE' });
      router.push('/dashboard/projects');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not archive project');
      setDeleting(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-40" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="mx-auto max-w-3xl">
        <Alert tone="danger" title="Project unavailable">
          {error ?? 'Project not found'}
        </Alert>
        <Link href="/dashboard/projects" className="btn-secondary mt-4">
          Back to library
        </Link>
      </div>
    );
  }

  const analysisReady = capabilities.data?.capabilities.projectUnderstanding?.available ?? false;
  const analysisDetail =
    capabilities.data?.capabilities.projectUnderstanding?.detail ??
    'Checking whether a language model is available…';

  const scriptReady = capabilities.data?.capabilities.scriptGeneration?.available ?? false;
  const scriptDetail =
    capabilities.data?.capabilities.scriptGeneration?.detail ??
    'Checking whether the script engine is available…';

  const voiceReady = capabilities.data?.capabilities.voiceGeneration?.available ?? false;
  const voiceDetail =
    capabilities.data?.capabilities.voiceGeneration?.detail ??
    'Checking whether a text-to-speech engine is available…';

  const presenterReady = capabilities.data?.capabilities.avatarGeneration?.available ?? false;
  const presenterDetail =
    capabilities.data?.capabilities.avatarGeneration?.detail ??
    'Checking whether presenter generation is available…';

  const renderReady = capabilities.data?.capabilities.videoGeneration?.available ?? false;
  const renderDetail =
    capabilities.data?.capabilities.videoGeneration?.detail ??
    'Checking whether the video engine is available…';

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title={project.name}
        description={project.description ?? 'No description provided.'}
        actions={
          <>
            <StatusPill status={project.status} />
            <button type="button" className="btn-secondary" onClick={handleDelete} disabled={deleting}>
              {deleting ? 'Archiving…' : 'Archive'}
            </button>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-4">
        {[
          { label: 'Source', value: project.sourceType ?? '—' },
          { label: 'Files', value: project.files.length },
          { label: 'Scripts', value: project.counts.scripts },
          { label: 'Videos', value: project.counts.videos },
        ].map((stat) => (
          <div key={stat.label} className="panel p-4">
            <p className="text-xs uppercase tracking-wide text-ink-faint">{stat.label}</p>
            <p className="mt-1.5 font-mono text-sm text-ink">{stat.value}</p>
          </div>
        ))}
      </div>

      <section className="mt-8">
        <h2 className="mb-3 font-display text-lg font-semibold">Project analysis</h2>
        <AnalysisPanel
          // Re-mount after each run so the panel's local result state does not go stale.
          key={project.latestAnalysis?.id ?? 'none'}
          project={project}
          analysisAvailable={analysisReady}
          analysisDetail={analysisDetail}
          onCompleted={() => void load()}
        />
      </section>

      <section className="mt-8">
        <h2 className="mb-3 font-display text-lg font-semibold">Script &amp; storyboard</h2>
        <ScriptPanel
          project={project}
          scriptAvailable={scriptReady}
          scriptDetailMessage={scriptDetail}
          onChanged={() => void load()}
        />
      </section>

      <section className="mt-8">
        <h2 className="mb-3 font-display text-lg font-semibold">Narration</h2>
        <NarrationPanel
          project={project}
          voiceAvailable={voiceReady}
          voiceDetailMessage={voiceDetail}
          onChanged={() => void load()}
        />
      </section>

      <section className="mt-8">
        <h2 className="mb-3 font-display text-lg font-semibold">Presenter</h2>
        <div className="panel p-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={presenterReady ? 'success' : 'warning'}>
              {presenterReady ? 'Available' : 'Unavailable'}
            </Badge>
            <span className="text-xs text-ink-faint">Phase 4</span>
          </div>
          <p className="mt-3 text-sm text-ink-muted">{presenterDetail}</p>
          <p className="mt-2 text-xs text-ink-faint">
            Presenter animation is never simulated. Without a CUDA GPU no talking-head video is
            produced, and this panel says so instead of showing a placeholder.
          </p>
        </div>
      </section>

      <section className="mt-8">
        <h2 className="mb-3 font-display text-lg font-semibold">Render video</h2>
        <RenderPanel
          project={project}
          renderAvailable={renderReady}
          renderDetailMessage={renderDetail}
          onChanged={() => void load()}
        />
      </section>

      <section className="mt-8">
        <h2 className="mb-3 font-display text-lg font-semibold">Uploaded files</h2>
        <UploadPanel
          projectId={project.id}
          files={project.files}
          disabled={false}
          disabledReason="File upload is disabled."
          onChanged={() => void load()}
        />
      </section>

      <section className="mt-8">
        <h2 className="mb-3 font-display text-lg font-semibold">Next steps</h2>
        <div className="panel p-5">
          <ol className="space-y-3 text-sm">
            {[
              { label: 'Analyse the project', phase: 'Phase 2', done: project.latestAnalysis?.status === 'COMPLETED' },
              { label: 'Generate marketing script', phase: 'Phase 3', done: Boolean(project.latestScript) },
              {
                label: 'Generate and approve storyboard',
                phase: 'Phase 3',
                done: project.latestStoryboard?.isApproved === true,
              },
              {
                label: 'Cast an AI presenter and narrate',
                phase: 'Phase 4',
                done: Boolean(project.latestNarration),
              },
              { label: 'Render the final video', phase: 'Phase 5', done: Boolean(project.latestVideo) },
            ].map((step) => (
              <li key={step.label} className="flex items-center gap-3">
                <span
                  className={
                    step.done
                      ? 'flex size-5 items-center justify-center rounded-full bg-success/20 text-success'
                      : 'flex size-5 items-center justify-center rounded-full border border-surface-border text-ink-faint'
                  }
                  aria-hidden
                >
                  {step.done ? '✓' : ''}
                </span>
                <span className={step.done ? 'text-ink' : 'text-ink-muted'}>{step.label}</span>
                <span className="ml-auto badge border-surface-border bg-canvas-raised text-ink-faint">
                  {step.phase}
                </span>
              </li>
            ))}
          </ol>
          <p className="mt-4 flex items-start gap-2 rounded-lg border border-surface-border bg-canvas-raised p-3 text-xs text-ink-faint">
            <SparklesIcon size={14} className="mt-0.5 shrink-0" />
            Buttons for unavailable stages are intentionally absent — the app never simulates a
            generation step.
          </p>
        </div>
      </section>
    </div>
  );
}
