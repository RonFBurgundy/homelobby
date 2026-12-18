import { useEffect, useState } from 'react';
import type { GuidesConfigResponse } from '@homelobby/shared';
import { fetchGuidesConfig } from '../services';

export interface UseGuidesConfigResult {
  readonly config: GuidesConfigResponse | null;
  readonly loading: boolean;
  readonly error: string | null;
}

export interface UseGuidesConfigOptions {
  /** Config kept from an earlier visit: shown at once while a fresh one loads quietly. */
  readonly initial?: GuidesConfigResponse;
  /** Called with the latest config whenever it changes. */
  readonly onData?: (config: GuidesConfigResponse) => void;
}

export function useGuidesConfig(
  enabled: boolean,
  options: UseGuidesConfigOptions = {},
): UseGuidesConfigResult {
  const { initial, onData } = options;
  const [config, setConfig] = useState<GuidesConfigResponse | null>(initial ?? null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchGuidesConfig()
      .then((next) => {
        if (!cancelled) {
          setConfig(next);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load guide settings');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  useEffect(() => {
    if (config !== null) {
      onData?.(config);
    }
  }, [config, onData]);

  return { config, loading, error };
}
