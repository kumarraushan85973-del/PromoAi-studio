'use client';

import type { StoryboardDetail } from '@promoai/shared';
import { Alert } from './alert';
import { Badge } from './badge';

function Field({ label, value }: { label: string; value: string }) {
  if (!value.trim()) return null;
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">{label}</p>
      <p className="mt-0.5 whitespace-pre-line text-sm text-ink-muted">{value}</p>
    </div>
  );
}

/** Render a stored storyboard scene by scene. Only ever called with a real storyboard. */
export function StoryboardCard({
  storyboard,
  onApprove,
  busy,
}: {
  storyboard: StoryboardDetail;
  onApprove?: () => void;
  busy?: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="panel p-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={storyboard.isApproved ? 'success' : 'neutral'}>
            {storyboard.isApproved ? 'Approved' : 'Draft'}
          </Badge>
          <Badge>v{storyboard.version}</Badge>
          <Badge>{storyboard.scenes.length} scenes</Badge>
          {storyboard.model ? <Badge>{storyboard.model}</Badge> : null}
          {storyboard.totalDurationSeconds !== null ? (
            <span className="text-xs text-ink-faint">≈{storyboard.totalDurationSeconds}s total</span>
          ) : null}
        </div>

        {storyboard.warnings.length > 0 ? (
          <div className="mt-4">
            <Alert tone="warning" title="Timeline warnings">
              <ul className="list-disc space-y-1 pl-4">
                {storyboard.warnings.map((warning, index) => (
                  <li key={index}>{warning}</li>
                ))}
              </ul>
            </Alert>
          </div>
        ) : null}

        {!storyboard.isApproved && onApprove ? (
          <div className="mt-4 flex items-center gap-2">
            <button type="button" className="btn-primary" onClick={onApprove} disabled={busy}>
              Approve storyboard
            </button>
            <p className="text-xs text-ink-faint">
              Video generation is blocked until the storyboard is approved.
            </p>
          </div>
        ) : null}
      </div>

      {storyboard.scenes.map((scene) => (
        <div key={scene.sceneNumber} className="panel p-5">
          <div className="flex items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-full bg-primary-500/15 font-mono text-xs text-primary-300">
              {scene.sceneNumber}
            </span>
            <span className="text-sm font-medium text-ink">Scene {scene.sceneNumber}</span>
            <span className="ml-auto text-xs text-ink-faint">{scene.durationSeconds}s</span>
          </div>

          {scene.dialogue ? (
            <p className="mt-3 whitespace-pre-line border-l-2 border-primary-500/40 pl-3 text-sm italic leading-relaxed text-ink">
              “{scene.dialogue}”
            </p>
          ) : null}

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Field label="Camera" value={scene.cameraFraming} />
            <Field label="Background" value={scene.background} />
            <Field label="Visuals" value={scene.visualInstructions} />
            <Field label="Animation" value={scene.animationInstructions} />
            <Field label="On-screen text" value={scene.onScreenText} />
            <Field label="Transition" value={scene.transition} />
            <Field label="Voice-over" value={scene.voiceOverInstructions} />
          </div>
        </div>
      ))}
    </div>
  );
}
