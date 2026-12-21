'use client';

import { useState } from 'react';
import type { AnalysisDetail, ProjectDetail } from '@promoai/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { Alert } from './alert';
import { AnalysisCard } from './analysis-report';
import { Spinner } from './feedback';
import { GithubIcon, SparklesIcon } from './icons';
import { Select } from './input';

type SourceKind = 'description' | 'github' | 'file';

/**
 * The analysis controls. `analysisAvailable` comes from the capability matrix, so an
 * unconfigured LLM disables the button with the real reason instead of failing after a click.
 */
export function AnalysisPanel({
  project,
  analysisAvailable,
  analysisDetail,
  onCompleted,
}: {
  project: ProjectDetail;
  analysisAvailable: boolean;
  analysisDetail: string;
  onCompleted: () => void;
}) {
  const [sourceKind, setSourceKind] = useState<SourceKind>('description');
  const [githubUrl, setGithubUrl] = useState('');
  const [fileId, setFileId] = useState(project.files[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AnalysisDetail | null>(null);

  const shown = result ?? project.latestAnalysis;
  const hasDescription = (project.description?.trim().length ?? 0) >= 20;
  const fileOptions = project.files
    .filter((file) => file.sourceType !== 'GITHUB')
    .map((file) => ({ value: file.id, label: file.originalName }));

  async function run() {
    setError(null);
    setBusy(true);
    try {
      const source =
        sourceKind === 'description'
          ? ({ kind: 'description' } as const)
          : sourceKind === 'github'
            ? ({ kind: 'github', url: githubUrl.trim() } as const)
            : ({ kind: 'file', fileId } as const);

      const analysis = await apiFetch<AnalysisDetail>(`/projects/${project.id}/analysis`, {
        method: 'POST',
        body: { source },
      });
      setResult(analysis);
      onCompleted();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'The analysis request failed.');
    } finally {
      setBusy(false);
    }
  }

  const canRun =
    analysisAvailable &&
    !busy &&
    ((sourceKind === 'description' && hasDescription) ||
      (sourceKind === 'github' && githubUrl.trim().length > 0) ||
      (sourceKind === 'file' && fileId.length > 0));

  return (
    <div className="space-y-4">
      {!analysisAvailable ? (
        <Alert tone="warning" title="Analysis needs a language model">
          {analysisDetail}
        </Alert>
      ) : null}

      {error ? (
        <Alert tone="danger" title="Could not run the analysis">
          {error}
        </Alert>
      ) : null}

      <div className="panel space-y-4 p-5">
        <div>
          <p className="field-label">What should be analysed?</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            {[
              {
                kind: 'description' as const,
                label: 'Project description',
                hint: hasDescription ? 'Uses the description you wrote' : 'Add a description first',
                disabled: !hasDescription,
              },
              {
                kind: 'file' as const,
                label: 'Uploaded file',
                hint: fileOptions.length > 0 ? `${fileOptions.length} file(s) available` : 'Upload a file first',
                disabled: fileOptions.length === 0,
              },
              {
                kind: 'github' as const,
                label: 'GitHub repository',
                hint: 'Public repo URL',
                disabled: false,
              },
            ].map((option) => (
              <button
                key={option.kind}
                type="button"
                disabled={option.disabled || busy}
                onClick={() => {
                  setSourceKind(option.kind);
                  if (option.kind === 'file' && !fileId && fileOptions[0]) setFileId(fileOptions[0].value);
                }}
                className={
                  sourceKind === option.kind
                    ? 'rounded-xl border border-primary-500/60 bg-primary-500/10 p-3 text-left'
                    : 'rounded-xl border border-surface-border p-3 text-left hover:border-surface-border/80 hover:bg-surface-hover disabled:opacity-50'
                }
                aria-pressed={sourceKind === option.kind}
              >
                <span className="block text-sm font-medium text-ink">{option.label}</span>
                <span className="mt-0.5 block text-xs text-ink-faint">{option.hint}</span>
              </button>
            ))}
          </div>
        </div>

        {sourceKind === 'github' ? (
          <label className="block">
            <span className="field-label">Repository URL</span>
            <div className="mt-1.5 flex items-center gap-2">
              <GithubIcon size={16} className="shrink-0 text-ink-faint" />
              <input
                type="url"
                className="field"
                placeholder="https://github.com/owner/repo"
                value={githubUrl}
                onChange={(event) => setGithubUrl(event.target.value)}
                disabled={busy}
              />
            </div>
            <span className="mt-1.5 block text-xs text-ink-faint">
              Public repositories only. Facts are read from the GitHub REST API; no token is
              required, but one raises the rate limit.
            </span>
          </label>
        ) : null}

        {sourceKind === 'file' && fileOptions.length > 0 ? (
          <Select
            label="File to analyse"
            options={fileOptions}
            value={fileId}
            onChange={(event) => setFileId(event.target.value)}
            disabled={busy}
            hint="PDF, DOCX, Markdown and text are read directly; ZIP archives are unpacked safely first."
          />
        ) : null}

        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-ink-faint">
            Analysis runs synchronously and can take up to a couple of minutes on CPU.
          </p>
          <button type="button" className="btn-primary" disabled={!canRun} onClick={() => void run()}>
            {busy ? <Spinner /> : <SparklesIcon size={16} />}
            {busy ? 'Analysing…' : 'Analyse project'}
          </button>
        </div>
      </div>

      {shown ? (
        <div>
          <h3 className="mb-3 font-display text-sm font-semibold uppercase tracking-wide text-ink-faint">
            {result ? 'This run' : 'Latest analysis'}
          </h3>
          <AnalysisCard analysis={shown} />
        </div>
      ) : (
        <p className="rounded-xl2 border border-dashed border-surface-border bg-canvas-raised/40 px-5 py-8 text-center text-sm text-ink-muted">
          No analysis has been run for this project. Nothing is shown until a real one exists.
        </p>
      )}
    </div>
  );
}
