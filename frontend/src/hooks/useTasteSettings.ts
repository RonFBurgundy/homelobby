import { useCallback, useEffect, useState } from 'react';
import type { TasteSettings } from '@homelobby/shared';
import { fetchTasteSettings, saveTasteGenres } from '../services/musicTasteApi';

export interface UseTasteSettingsReturn {
  /** Last server state; null until the first load finishes. */
  readonly data: TasteSettings | null;
  readonly isLoading: boolean;
  readonly isSaving: boolean;
  /** Message for the last failed load or save. */
  readonly error: string | null;
  readonly reload: () => Promise<void>;
  /** Resolves true when the genre choices were stored. */
  readonly saveGenres: (liked: readonly string[], hidden: readonly string[]) => Promise<boolean>;
}

/** The signed-in user's liked and hidden genres, plus the genres suggested from their listening. */
export function useTasteSettings(enabled: boolean, csrfToken: string | null): UseTasteSettingsReturn {
  const [data, setData] = useState<TasteSettings | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(enabled);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    setError(null);
    try {
      setData(await fetchTasteSettings());
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not load your genre choices');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (enabled) void reload();
  }, [enabled, reload]);

  const saveGenres = useCallback(
    async (liked: readonly string[], hidden: readonly string[]): Promise<boolean> => {
      if (!csrfToken) {
        setError('Session expired. Reload and try again.');
        return false;
      }
      setIsSaving(true);
      setError(null);
      try {
        setData(await saveTasteGenres(liked, hidden, csrfToken));
        return true;
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Could not save your genres');
        return false;
      } finally {
        setIsSaving(false);
      }
    },
    [csrfToken],
  );

  return { data, isLoading, isSaving, error, reload, saveGenres };
}
