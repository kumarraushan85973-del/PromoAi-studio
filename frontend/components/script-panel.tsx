'use client';

import { useState } from 'react';
import {
  ASPECT_RATIOS,
  SCRIPT_STYLES,
  type GenerationOutcome,
  type ProjectDetail,
  type ScriptConfig,
  type ScriptDetail,
  type StoryboardDetail,
} from '@promoai/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { Alert } from './alert';
import { Input, Select, Textarea } from './input';
import { Spinner } from './feedback';
import { ScriptCard } from './script-card';
import { StoryboardCard } from './storyboard-card';
import { SparklesIcon } from './icons';

const DEFAULT_CONFIG: ScriptConfig = {
  durationSeconds: 30,
  language: 'en',
  presenterGender: 'any',
  presenterAppearance: '',
  style: 'friendly',
  tone: '',
  targetAudience: '',
  platform: 'general',
  aspectRatio: '16:9',
};

function OutcomeAlert({ outcome }: { outcome: GenerationOutcome }) {
  if (outcome.succeeded) return null;
  return (
    <Alert
      tone={outcome.status === 'not_configured' ? 'warning' : 'danger'}
      title={
        outcome.status === 'not_configured'
          ? 'The language model is not available'
          : 'Generation did not complete'
      }
    >
      {outcome.reason}
      {outcome.remedy ? <span className="mt-1 block text-xs">{outcome.remedy}</span> : null}
    </Alert>
  );
}

/**
 * Phase 3 controls: write a script, edit it, approve it, then build and approve a storyboard.
 * Every button that could produce content is disabled when the capability is unavailable, and
 * the real reason is shown instead of failing after the click.
 */
export function ScriptPanel({
  project,
  scriptAvailable,
  scriptDetailMessage,
  onChanged,
}: {
  project: ProjectDetail;
  scriptAvailable: boolean;
  scriptDetailMessage: string;
  onChanged: () => void;
}) {
  const [config, setConfig] = useState<ScriptConfig>(DEFAULT_CONFIG);
  const [script, setScript] = useState<ScriptDetail | null>(project.latestScript);
  const [storyboard, setStoryboard] = useState<StoryboardDetail | null>(project.latestStoryboard);
  const [outcome, setOutcome] = useState<GenerationOutcome | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | 'script' | 'approve-script' | 'storyboard' | 'approve-storyboard'>(
    null,
  );
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({ title: '', hook: '', body: '', callToAction: '' });

  const analysisReady = project.latestAnalysis?.status === 'COMPLETED';

  function set<K extends keyof ScriptConfig>(key: K, value: ScriptConfig[K]) {
    setConfig((previous) => ({ ...previous, [key]: value }));
  }

  async function generate() {
    setError(null);
    setOutcome(null);
    setWarnings([]);
    setBusy('script');
    try {
      const response = await apiFetch<{
        script: ScriptDetail | null;
        outcome: GenerationOutcome;
        warnings: string[];
      }>(`/projects/${project.id}/scripts`, { method: 'POST', body: { config } });

      setOutcome(response.outcome);
      setWarnings(response.warnings);
      if (response.script) {
        setScript(response.script);
        // A new script invalidates any storyboard built from the previous one.
        setStoryboard(null);
        onChanged();
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'The script request failed.');
    } finally {
      setBusy(null);
    }
  }

  async function approveScript() {
    if (!script) return;
    setError(null);
    setBusy('approve-script');
    try {
      setScript(await apiFetch<ScriptDetail>(`/projects/${project.id}/scripts/${script.id}/approve`, {
        method: 'POST',
      }));
      onChanged();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not approve the script.');
    } finally {
      setBusy(null);
    }
  }

  async function saveEdits() {
    if (!script) return;
    setError(null);
    setBusy('approve-script');
    try {
      const updated = await apiFetch<ScriptDetail>(`/projects/${project.id}/scripts/${script.id}`, {
        method: 'PATCH',
        body: draft,
      });
      setScript(updated);
      setEditing(false);
      onChanged();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not save the edits.');
    } finally {
      setBusy(null);
    }
  }

  async function buildStoryboard() {
    if (!script) return;
    setError(null);
    setOutcome(null);
    setBusy('storyboard');
    try {
      const response = await apiFetch<{
        storyboard: StoryboardDetail | null;
        outcome: GenerationOutcome;
      }>(`/projects/${project.id}/storyboards`, {
        method: 'POST',
        body: { scriptId: script.id, config },
      });
      setOutcome(response.outcome);
      if (response.storyboard) {
        setStoryboard(response.storyboard);
        onChanged();
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'The storyboard request failed.');
    } finally {
      setBusy(null);
    }
  }

  async function approveStoryboard() {
    if (!storyboard) return;
    setError(null);
    setBusy('approve-storyboard');
    try {
      setStoryboard(
        await apiFetch<StoryboardDetail>(
          `/projects/${project.id}/storyboards/${storyboard.id}/approve`,
          { method: 'POST' },
        ),
      );
      onChanged();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not approve the storyboard.');
    } finally {
      setBusy(null);
    }
  }

  function beginEdit() {
    if (!script) return;
    setDraft({
      title: script.title,
      hook: script.hook,
      body: script.body,
      callToAction: script.callToAction,
    });
    setEditing(true);
  }

  return (
    <div className="space-y-4">
      {!scriptAvailable ? (
        <Alert tone="warning" title="Script generation needs a language model">
          {scriptDetailMessage}
        </Alert>
      ) : null}

      {!analysisReady ? (
        <Alert tone="info" title="Run an analysis first">
          A script is written from the project analysis. Analyse the project above, then come back.
        </Alert>
      ) : null}

      {error ? (
        <Alert tone="danger" title="Request failed">
          {error}
        </Alert>
      ) : null}

      {outcome ? <OutcomeAlert outcome={outcome} /> : null}

      {warnings.length > 0 ? (
        <Alert tone="warning" title="Warnings">
          <ul className="list-disc space-y-1 pl-4">
            {warnings.map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
          </ul>
        </Alert>
      ) : null}

      <div className="panel space-y-4 p-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            label="Duration (seconds)"
            type="number"
            min={10}
            max={180}
            value={config.durationSeconds}
            onChange={(event) => set('durationSeconds', Number(event.target.value))}
            hint="Roughly 2.5 spoken words per second."
            disabled={busy !== null}
          />
          <Select
            label="Style"
            options={SCRIPT_STYLES.map((style) => ({ value: style, label: style }))}
            value={config.style}
            onChange={(event) => set('style', event.target.value as ScriptConfig['style'])}
            disabled={busy !== null}
          />
          <Select
            label="Aspect ratio"
            options={ASPECT_RATIOS.map((ratio) => ({ value: ratio, label: ratio }))}
            value={config.aspectRatio}
            onChange={(event) => set('aspectRatio', event.target.value as ScriptConfig['aspectRatio'])}
            disabled={busy !== null}
          />
          <Select
            label="Presenter"
            options={[
              { value: 'any', label: 'Any' },
              { value: 'female', label: 'Female' },
              { value: 'male', label: 'Male' },
            ]}
            value={config.presenterGender}
            onChange={(event) =>
              set('presenterGender', event.target.value as ScriptConfig['presenterGender'])
            }
            disabled={busy !== null}
          />
          <Input
            label="Language"
            value={config.language}
            onChange={(event) => set('language', event.target.value)}
            disabled={busy !== null}
          />
          <Input
            label="Platform"
            value={config.platform}
            onChange={(event) => set('platform', event.target.value)}
            hint="e.g. LinkedIn, YouTube, product page"
            disabled={busy !== null}
          />
          <div className="sm:col-span-2">
            <Input
              label="Tone"
              value={config.tone}
              onChange={(event) => set('tone', event.target.value)}
              placeholder="Confident, plain-spoken, no hype"
              disabled={busy !== null}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-ink-faint">
            Runs synchronously and can take up to a couple of minutes on CPU. Each run creates a new
            version.
          </p>
          <button
            type="button"
            className="btn-primary"
            disabled={!scriptAvailable || !analysisReady || busy !== null}
            onClick={() => void generate()}
          >
            {busy === 'script' ? <Spinner /> : <SparklesIcon size={16} />}
            {busy === 'script' ? 'Writing…' : script ? 'Write a new version' : 'Write script'}
          </button>
        </div>
      </div>

      {editing && script ? (
        <div className="panel space-y-3 p-5">
          <Input
            label="Title"
            value={draft.title}
            onChange={(event) => setDraft({ ...draft, title: event.target.value })}
          />
          <Textarea
            label="Hook"
            value={draft.hook}
            onChange={(event) => setDraft({ ...draft, hook: event.target.value })}
          />
          <Textarea
            label="Body"
            className="min-h-40"
            value={draft.body}
            onChange={(event) => setDraft({ ...draft, body: event.target.value })}
          />
          <Textarea
            label="Call to action"
            value={draft.callToAction}
            onChange={(event) => setDraft({ ...draft, callToAction: event.target.value })}
          />
          <div className="flex gap-2">
            <button type="button" className="btn-primary" onClick={() => void saveEdits()} disabled={busy !== null}>
              Save edits
            </button>
            <button type="button" className="btn-secondary" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {script ? (
        <ScriptCard
          script={script}
          busy={busy !== null}
          onEdit={beginEdit}
          onApprove={() => void approveScript()}
        />
      ) : (
        <p className="rounded-xl2 border border-dashed border-surface-border bg-canvas-raised/40 px-5 py-8 text-center text-sm text-ink-muted">
          No script has been written for this project. Nothing is shown until a real one exists.
        </p>
      )}

      {script?.isApproved ? (
        <div className="flex flex-wrap items-center justify-between gap-3 panel p-5">
          <p className="text-xs text-ink-faint">
            The approved script is the source the storyboard must cover.
          </p>
          <button
            type="button"
            className="btn-primary"
            disabled={!scriptAvailable || busy !== null}
            onClick={() => void buildStoryboard()}
          >
            {busy === 'storyboard' ? <Spinner /> : <SparklesIcon size={16} />}
            {busy === 'storyboard' ? 'Storyboarding…' : storyboard ? 'Rebuild storyboard' : 'Build storyboard'}
          </button>
        </div>
      ) : null}

      {storyboard ? (
        <StoryboardCard
          storyboard={storyboard}
          busy={busy !== null}
          onApprove={() => void approveStoryboard()}
        />
      ) : null}
    </div>
  );
}
