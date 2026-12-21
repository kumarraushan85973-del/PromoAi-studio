/**
 * Capability + health hooks.
 *
 * The UI renders engine availability from these hooks, so an unconfigured engine always
 * shows up as unavailable with its real reason instead of a working-looking control.
 */

'use client';

import { useCallback, useEffect, useState } from 'react';
import type { CapabilityMatrix, DashboardStats, HealthReport } from '@promoai/shared';
import { apiFetch, fetchHealth } from './api';

interface AsyncState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

function useAsyncResource<T>(loader: () => Promise<T>, deps: unknown[] = []): AsyncState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);

  const reload = useCallback(() => setNonce((value) => value + 1), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loader()
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Request failed');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce, ...deps]);

  return { data, error, loading, reload };
}

export function useCapabilities(): AsyncState<CapabilityMatrix> {
  return useAsyncResource<CapabilityMatrix>(() => apiFetch('/system/capabilities', { anonymous: true }));
}

export function useHealth(): AsyncState<HealthReport> {
  return useAsyncResource<HealthReport>(() => fetchHealth<HealthReport>());
}

export function useDashboardStats(enabled: boolean): AsyncState<DashboardStats> {
  return useAsyncResource<DashboardStats>(
    () =>
      enabled
        ? apiFetch<DashboardStats>('/dashboard/stats')
        : Promise.reject(new Error('Not authenticated')),
    [enabled],
  );
}
