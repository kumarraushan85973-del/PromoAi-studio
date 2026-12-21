'use client';

/**
 * Live subsystem status for the landing page.
 *
 * Reads /health/full from the real backend. If the API is unreachable the badge says so;
 * it never falls back to a fake "all systems operational".
 */

import { useHealth, useCapabilities } from '@/lib/hooks';
import { StatusBadge, stateLabel } from '@/components/capability-gate';
import { Skeleton } from '@/components/feedback';

const LABELS: Record<string, string> = {
  database: 'PostgreSQL',
  redis: 'Redis queue',
  llm: 'Local LLM',
  ffmpeg: 'FFmpeg',
  ffprobe: 'FFprobe',
  comfyui: 'ComfyUI',
  'remote-gpu': 'Remote GPU',
  'ai-engine': 'AI engine',
  storage: 'Storage',
};

export function PipelineStatus() {
  const health = useHealth();
  const capabilities = useCapabilities();

  if (health.loading) {
    return (
      <div className="panel p-6">
        <Skeleton className="h-4 w-40" />
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-12" />
          ))}
        </div>
      </div>
    );
  }

  if (health.error || !health.data) {
    return (
      <div className="panel border-danger/30 p-6">
        <p className="font-display text-sm font-semibold text-ink">Backend not reachable</p>
        <p className="mt-1.5 text-sm text-ink-muted">
          {health.error ?? 'Unknown error'} Start the API with <code className="font-mono text-xs">npm run dev</code> and reload.
        </p>
      </div>
    );
  }

  const components = health.data.components.filter((component) => component.name !== 'ai-engine');

  return (
    <div className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-surface-border px-6 py-4">
        <div>
          <p className="font-display text-sm font-semibold text-ink">Live system status</p>
          <p className="mt-0.5 text-xs text-ink-muted">
            Read from this deployment&apos;s real health probes · execution mode{' '}
            <span className="font-mono text-ink">{health.data.executionMode}</span>
          </p>
        </div>
        <StatusBadge state={health.data.status} />
      </div>

      <div className="grid gap-px bg-surface-border sm:grid-cols-2 lg:grid-cols-3">
        {components.map((component) => (
          <div key={component.name} className="bg-canvas-raised px-5 py-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-ink">{LABELS[component.name] ?? component.name}</span>
              <span
                className={
                  component.state === 'ok'
                    ? 'text-[0.7rem] text-success'
                    : component.state === 'degraded'
                      ? 'text-[0.7rem] text-warning'
                      : 'text-[0.7rem] text-ink-faint'
                }
              >
                {stateLabel(component.state)}
              </span>
            </div>
            <p className="mt-1 line-clamp-2 text-xs text-ink-faint" title={component.detail}>
              {component.detail}
            </p>
          </div>
        ))}
      </div>

      {capabilities.data ? (
        <div className="border-t border-surface-border px-6 py-4">
          <p className="text-xs text-ink-faint">
            Generation engines:{' '}
            {(() => {
              const caps = capabilities.data.capabilities;
              const keys = ['projectUnderstanding', 'scriptGeneration', 'storyboardGeneration', 'avatarGeneration', 'voiceGeneration', 'videoGeneration'];
              const ready = keys.filter((key) => caps[key]?.available).length;
              return ready === 0
                ? 'none available in this build. Every generation endpoint reports "not configured" rather than faking output.'
                : `${ready} of ${keys.length} available.`;
            })()}
          </p>
        </div>
      ) : null}
    </div>
  );
}
