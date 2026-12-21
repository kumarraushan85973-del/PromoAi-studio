'use client';

import { useCallback, useEffect, useState } from 'react';
import type { GenerationOutcome, NarrationDetail, ProjectDetail } from '@promoai/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { Alert } from './alert';
import { Badge } from './badge';
import { Input, Select } from './input';
import { Spinner } from './feedback';
import { SparklesIcon } from './icons';

interface VoiceOption {
  id: string;
  name: string;
  language: string;
  gender: string;
}

/**
 * Phase 4 narration controls.
 *
 * Narration is only possible from an approved storyboard, and the produced audio is streamed
 * back from the API so the user hears the real file rather than a simulated player.
 */
export function NarrationPanel({
  project,
  voiceAvailable,
  voiceDetailMessage,
  onChanged,
}: {
  project: ProjectDetail;
  voiceAvailable: boolean;
  voiceDetailMessage: string;
  onChanged: () => void;
}) {
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [voiceId, setVoiceId] = useState('');
  const [speed, setSpeed] = useState(1);
  const [narration, setNarration] = useState<NarrationDetail | null>(project.latestNarration);
  const [outcome, setOutcome] = useState<GenerationOutcome | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const storyboard = project.latestStoryboard;
  const storyboardApproved = storyboard?.isApproved === true;

  const loadVoices = useCallback(async () => {
    try {
      const response = await apiFetch<{ voices: VoiceOption[]; outcome: GenerationOutcome }>(
        `/projects/${project.id}/voices`,
      );
      setVoices(response.voices);
      if (response.voices[0] && !voiceId) setVoiceId(response.voices[0].id);
      if (!response.outcome.succeeded) setOutcome(response.outcome);
    } catch {
      // A failure to list voices is already surfaced by the capability alert above.
    }
  }, [project.id, voiceId]);

  useEffect(() => {
    if (voiceAvailable) void loadVoices();
  }, [voiceAvailable, loadVoices]);

  async function narrate() {
    if (!storyboard) return;
    setError(null);
    setOutcome(null);
    setWarnings([]);
    setBusy(true);
    try {
      const response = await apiFetch<{
        narration: NarrationDetail | null;
        outcome: GenerationOutcome;
        warnings: string[];
      }>(`/projects/${project.id}/narrations`, {
        method: 'POST',
        body: { storyboardId: storyboard.id, voiceId, speed },
      });
      setOutcome(response.outcome);
      setWarnings(response.warnings);
      if (response.narration) {
        setNarration(response.narration);
        onChanged();
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'The narration request failed.');
    } finally {
      setBusy(false);
    }
  }

  const canNarrate = voiceAvailable && storyboardApproved && voiceId.length > 0 && !busy;

  return (
    <div className="space-y-4">
      {!voiceAvailable ? (
        <Alert tone="warning" title="Voice narration needs a text-to-speech engine">
          {voiceDetailMessage}
        </Alert>
      ) : null}

      {voiceAvailable && !storyboardApproved ? (
        <Alert tone="info" title="Approve a storyboard first">
          Narration is spoken from the approved storyboard&apos;s scene dialogue, so nothing
          unapproved can reach the audio.
        </Alert>
      ) : null}

      {error ? (
        <Alert tone="danger" title="Request failed">
          {error}
        </Alert>
      ) : null}

      {outcome && !outcome.succeeded ? (
        <Alert
          tone={outcome.status === 'not_configured' ? 'warning' : 'danger'}
          title={outcome.status === 'not_configured' ? 'Voice engine unavailable' : 'Narration failed'}
        >
          {outcome.reason}
          {outcome.remedy ? <span className="mt-1 block text-xs">{outcome.remedy}</span> : null}
        </Alert>
      ) : null}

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
          <Select
            label="Voice"
            options={
              voices.length > 0
                ? voices.map((voice) => ({
                    value: voice.id,
                    label: `${voice.name} (${voice.language})`,
                  }))
                : [{ value: '', label: 'No voices installed' }]
            }
            value={voiceId}
            onChange={(event) => setVoiceId(event.target.value)}
            disabled={busy || voices.length === 0}
            hint="Voices are read from the Piper model directory; nothing is listed that is not installed."
          />
          <Input
            label="Speed"
            type="number"
            min={0.5}
            max={2}
            step={0.05}
            value={speed}
            onChange={(event) => setSpeed(Number(event.target.value))}
            hint="0.5 is half speed, 2 is double."
            disabled={busy}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-ink-faint">
            Piper synthesises on the CPU; the duration is measured from the produced file.
          </p>
          <button type="button" className="btn-primary" disabled={!canNarrate} onClick={() => void narrate()}>
            {busy ? <Spinner /> : <SparklesIcon size={16} />}
            {busy ? 'Narrating…' : narration ? 'Re-narrate' : 'Generate narration'}
          </button>
        </div>
      </div>

      {narration ? (
        <div className="panel p-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="success">v{narration.version}</Badge>
            <Badge>{narration.voiceId}</Badge>
            <Badge>{narration.format.toUpperCase()}</Badge>
            {narration.sampleRate ? (
              <span className="text-xs text-ink-faint">
                {(narration.sampleRate / 1000).toFixed(1)} kHz
              </span>
            ) : null}
            <span className="text-xs text-ink-faint">
              {narration.durationSeconds.toFixed(2)}s measured
            </span>
          </div>

          <audio
            className="mt-4 w-full"
            controls
            preload="metadata"
            src={narration.audioUrl}
          >
            Your browser cannot play this audio file.
          </audio>

          <details className="mt-4">
            <summary className="cursor-pointer text-xs uppercase tracking-wide text-ink-faint">
              Narration text
            </summary>
            <p className="mt-2 whitespace-pre-line text-sm text-ink-muted">{narration.text}</p>
          </details>
        </div>
      ) : (
        <p className="rounded-xl2 border border-dashed border-surface-border bg-canvas-raised/40 px-5 py-8 text-center text-sm text-ink-muted">
          No narration has been produced for this project. Nothing is shown until real audio exists.
        </p>
      )}
    </div>
  );
}
