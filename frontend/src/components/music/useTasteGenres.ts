import { useCallback, useEffect, useState } from 'react';
import { genreKey, type TasteSettings } from '@homelobby/shared';
import { ApiError } from '../../services/http';
import { fetchTasteSettings, saveTasteGenres } from '../../services/musicTasteApi';
import { useToast } from '../ui';
import { tasteMapCache } from './tasteMap/tasteMapCache';
import { tasteHiddenStore } from './tasteHiddenStore';

/** The server stores at most this many liked and this many hidden genres. */
const MAX_PER_LIST = 50;

/** `none` removes the genre from both lists. */
export type GenreTarget = 'liked' | 'hidden' | 'none';

export interface UseTasteGenresReturn {
  /** Null until the first load finishes, and while there is nothing to edit. */
  readonly settings: TasteSettings | null;
  /** True when the account has no taste source, so nothing can be saved. */
  readonly noSource: boolean;
  readonly loadError: string | null;
  readonly saving: boolean;
  readonly setGenre: (name: string, target: GenreTarget) => Promise<void>;
}

/** The user's liked and hidden genres with optimistic single-genre changes. */
export function useTasteGenres(
  csrfToken: string | null,
  userId: number | null,
  refreshKey: number,
  onSaved?: () => void,
): UseTasteGenresReturn {
  const toast = useToast();
  const [settings, setSettings] = useState<TasteSettings | null>(null);
  const [noSource, setNoSource] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    setNoSource(false);
    fetchTasteSettings()
      .then((res) => {
        if (!cancelled) setSettings(res);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setSettings(null);
        if (err instanceof ApiError && err.status === 404) {
          setNoSource(true);
          return;
        }
        console.warn('Could not load genre choices', err instanceof Error ? err.message : err);
        setLoadError(err instanceof Error ? err.message : 'Could not load your genres');
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const setGenre = useCallback(
    async (name: string, target: GenreTarget): Promise<void> => {
      if (settings === null) return;
      if (!csrfToken) {
        toast.error('Sign in again to save that');
        return;
      }
      const key = genreKey(name);
      const others = (list: readonly string[]): string[] => list.filter((g) => genreKey(g) !== key);
      const liked = others(settings.likedGenres);
      const hidden = others(settings.hiddenGenres);
      if (target === 'liked') liked.push(name);
      if (target === 'hidden') hidden.push(name);
      if (liked.length > MAX_PER_LIST || hidden.length > MAX_PER_LIST) {
        toast.error(`You can keep up to ${MAX_PER_LIST} genres in each list. Remove one first.`);
        return;
      }
      const previous = settings;
      setSettings({ ...previous, likedGenres: liked, hiddenGenres: hidden });
      setSaving(true);
      try {
        const next = await saveTasteGenres(liked, hidden, csrfToken);
        setSettings(next);
        const kept = [...next.likedGenres, ...next.hiddenGenres].some((g) => genreKey(g) === key);
        if (target !== 'none' && !kept) {
          toast.error(`"${name}" is not a genre your taste service recognises.`);
        }
        const nowHidden = next.hiddenGenres.some((g) => genreKey(g) === key);
        if (nowHidden) tasteHiddenStore.hide(userId, 'genre', name);
        else {
          for (const g of previous.hiddenGenres) {
            if (genreKey(g) === key) tasteHiddenStore.unhide(userId, 'genre', g);
          }
        }
        tasteMapCache.invalidate(userId);
        onSaved?.();
      } catch (err: unknown) {
        setSettings(previous);
        toast.error(err instanceof Error ? err.message : 'Could not save your genres');
      } finally {
        setSaving(false);
      }
    },
    [csrfToken, onSaved, settings, toast, userId],
  );

  return { settings, noSource, loadError, saving, setGenre };
}
