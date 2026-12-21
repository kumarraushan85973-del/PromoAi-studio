'use client';

import { useEffect, useState } from 'react';
import { appSettingsSchema, type AppSettings, type HealthComponent } from '@promoai/shared';
import { apiFetch, ApiClientError } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';
import { useCapabilities, useHealth } from '@/lib/hooks';
import { PageHeader } from '@/components/dashboard-shell';
import { Input, Select } from '@/components/input';
import { Alert } from '@/components/alert';
import { Skeleton, Spinner } from '@/components/feedback';
import { StatusBadge, stateLabel } from '@/components/capability-gate';

export default function SettingsPage() {
  const { user, logout } = useAuth();
  const capabilities = useCapabilities();
  const health = useHealth();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<AppSettings>('/system/settings')
      .then(setSettings)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Failed to load settings'));
  }, []);

  async function save() {
    if (!settings) return;
    setMessage(null);
    setError(null);
    const parsed = appSettingsSchema.safeParse(settings);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Invalid settings');
      return;
    }
    setBusy(true);
    try {
      const saved = await apiFetch<AppSettings>('/system/settings', { method: 'PUT', body: parsed.data });
      setSettings(saved);
      setMessage('Settings saved.');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not save settings');
    } finally {
      setBusy(false);
    }
  }

  const environmentComponents: HealthComponent[] = health.data?.components ?? [];

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Settings" description="Your profile, defaults and a truthful view of the environment." />

      <div className="space-y-6">
        {/* Profile */}
        <section className="panel p-6">
          <h2 className="font-display text-lg font-semibold">Profile</h2>
          <dl className="mt-4 grid gap-4 sm:grid-cols-2">
            <div>
              <dt className="field-label">Name</dt>
              <dd className="text-sm text-ink">{user?.name ?? '—'}</dd>
            </div>
            <div>
              <dt className="field-label">Email</dt>
              <dd className="text-sm text-ink">{user?.email ?? '—'}</dd>
            </div>
            <div>
              <dt className="field-label">Role</dt>
              <dd className="text-sm text-ink">{user?.role ?? '—'}</dd>
            </div>
            <div>
              <dt className="field-label">Member since</dt>
              <dd className="text-sm text-ink">
                {user ? new Date(user.createdAt).toLocaleDateString('en-GB') : '—'}
              </dd>
            </div>
          </dl>
          <button type="button" className="btn-secondary mt-5" onClick={logout}>
            Sign out
          </button>
        </section>

        {/* Preferences */}
        <section className="panel p-6">
          <h2 className="font-display text-lg font-semibold">Preferences</h2>
          <p className="mt-1 text-sm text-ink-muted">
            Defaults applied to new projects. Persisted on your user record.
          </p>

          {message ? (
            <Alert tone="success" className="mt-4">
              {message}
            </Alert>
          ) : null}
          {error ? (
            <Alert tone="danger" className="mt-4">
              {error}
            </Alert>
          ) : null}

          {settings ? (
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <Select
                label="Default language"
                value={settings.defaultLanguage}
                onChange={(event) => setSettings({ ...settings, defaultLanguage: event.target.value })}
                options={[
                  { value: 'en', label: 'English' },
                  { value: 'es', label: 'Spanish' },
                  { value: 'fr', label: 'French' },
                  { value: 'de', label: 'German' },
                  { value: 'hi', label: 'Hindi' },
                  { value: 'pt', label: 'Portuguese' },
                ]}
              />
              <Select
                label="Default aspect ratio"
                value={settings.defaultAspectRatio}
                onChange={(event) =>
                  setSettings({ ...settings, defaultAspectRatio: event.target.value as AppSettings['defaultAspectRatio'] })
                }
                options={[
                  { value: '16:9', label: '16:9 — landscape' },
                  { value: '9:16', label: '9:16 — vertical' },
                  { value: '1:1', label: '1:1 — square' },
                  { value: '4:5', label: '4:5 — portrait' },
                ]}
              />
              <Input
                label="Execution mode (read-only)"
                value={settings.executionMode}
                readOnly
                hint="Set by the AI_EXECUTION_MODE environment variable on the server."
              />
              <label className="flex items-center gap-3 self-end pb-2.5 text-sm text-ink-muted">
                <input
                  type="checkbox"
                  checked={settings.telemetryEnabled}
                  onChange={(event) => setSettings({ ...settings, telemetryEnabled: event.target.checked })}
                  className="size-4 rounded border-surface-border bg-canvas-raised accent-primary-500"
                />
                Send anonymous usage telemetry
              </label>
            </div>
          ) : (
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <Skeleton className="h-16" />
              <Skeleton className="h-16" />
            </div>
          )}

          <button type="button" className="btn-primary mt-5" onClick={save} disabled={busy || !settings}>
            {busy ? <Spinner /> : null}
            Save preferences
          </button>
        </section>

        {/* Environment */}
        <section className="panel p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-semibold">Environment</h2>
              <p className="mt-1 text-sm text-ink-muted">
                Live probe results from the backend. Unavailable services are listed as such.
              </p>
            </div>
            {health.data ? <StatusBadge state={health.data.status} /> : null}
          </div>

          {health.error ? (
            <Alert tone="warning" className="mt-4">
              {health.error}
            </Alert>
          ) : null}

          <ul className="mt-4 divide-y divide-surface-border">
            {health.loading
              ? Array.from({ length: 4 }).map((_, index) => (
                  <li key={index} className="py-3">
                    <Skeleton className="h-8" />
                  </li>
                ))
              : environmentComponents.map((component) => (
                  <li key={component.name} className="flex items-start justify-between gap-4 py-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-ink">{component.name}</p>
                      <p className="mt-0.5 text-xs text-ink-faint">{component.detail}</p>
                    </div>
                    <span
                      className={
                        component.state === 'ok'
                          ? 'shrink-0 text-xs text-success'
                          : component.state === 'degraded'
                            ? 'shrink-0 text-xs text-warning'
                            : 'shrink-0 text-xs text-ink-faint'
                      }
                    >
                      {stateLabel(component.state)}
                    </span>
                  </li>
                ))}
          </ul>
        </section>

        {/* Capabilities */}
        <section className="panel p-6">
          <h2 className="font-display text-lg font-semibold">Generation engines</h2>
          <p className="mt-1 text-sm text-ink-muted">What this build can actually do right now.</p>
          <ul className="mt-4 divide-y divide-surface-border">
            {Object.entries(capabilities.data?.capabilities ?? {}).map(([key, capability]) => (
              <li key={key} className="flex items-start justify-between gap-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">{key}</p>
                  <p className="mt-0.5 text-xs text-ink-faint">{capability.detail}</p>
                </div>
                <span className={capability.available ? 'shrink-0 text-xs text-success' : 'shrink-0 text-xs text-ink-faint'}>
                  {capability.available ? capability.provider : 'Unavailable'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
