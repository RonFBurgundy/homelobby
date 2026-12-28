import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  TasteFeedbackKind,
  TasteMap,
  TasteMapArtist,
  TasteMapGenre,
  TasteMapWindow,
} from '@homelobby/shared';
import { fetchTasteMap, sendTasteFeedback } from '../services/musicTasteApi';
import { tasteMapCache } from '../components/music/tasteMap/tasteMapCache';
import { setTasteMapWindow } from '../components/music/tasteMap/tasteMapWindowStore';
import { tasteHiddenStore, useTasteHidden } from '../components/music/tasteHiddenStore';

/** What the card under the map is showing. */
export type TasteMapSelection =
  | { readonly kind: 'artist'; readonly key: string }
  | { readonly kind: 'genre'; readonly name: string };

export interface TasteMapNotice {
  readonly tone: 'ok' | 'error';
  readonly message: string;
}

export interface UseTasteMapReturn {
  readonly window: TasteMapWindow;
  readonly setWindow: (window: TasteMapWindow) => void;
  /** The map for the current window; stays on the previous window's map while the next one loads. */
  readonly data: TasteMap | null;
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly reload: () => void;
  /** True while the source is still drawing this window's map (polled every 10s until ready). */
  readonly isBuilding: boolean;
  readonly selection: TasteMapSelection | null;
  readonly setSelection: (selection: TasteMapSelection | null) => void;
  readonly selectedArtist: TasteMapArtist | null;
  readonly selectedGenre: TasteMapGenre | null;
  /** Lowercased names and genres the user hid (shared with Discover's cards); their lights and islands disappear at once. */
  readonly hiddenArtists: ReadonlySet<string>;
  readonly hiddenGenres: ReadonlySet<string>;
  readonly notice: TasteMapNotice | null;
  readonly sendFeedback: (kind: TasteFeedbackKind, name: string) => Promise<void>;
}

/** Loads the taste map for Discover's Map view (one request per window, kept in a session cache that outlives this hook) and holds the selection. */
export function useTasteMap(
  enabled: boolean,
  csrfToken: string | null,
  userId: number | null = null,
  fetchMap: (window: TasteMapWindow) => Promise<TasteMap> = fetchTasteMap,
): UseTasteMapReturn {
  const [window, setWindowState] = useState<TasteMapWindow>('365d');
  const [data, setData] = useState<TasteMap | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState<TasteMapSelection | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const { artists: hiddenArtists, genres: hiddenGenres } = useTasteHidden(userId, enabled);
  const [notice, setNotice] = useState<TasteMapNotice | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const cached = tasteMapCache.peek(userId, window);
    let cancelled = false;
    if (cached) {
      setData(cached.map);
      setError(null);
      setIsLoading(false);
      if (tasteMapCache.isStale(cached)) {
        // Show the cached map now and refresh it quietly; a failed refresh keeps what is on screen.
        tasteMapCache
          .load(userId, window, fetchMap)
          .then((map) => {
            if (!cancelled) setData(map);
          })
          .catch((err: unknown) => {
            console.warn('Could not refresh the taste map', { window, err: err instanceof Error ? err.message : 'Unknown error' });
          });
      }
      return () => {
        cancelled = true;
      };
    }
    setIsLoading(true);
    setError(null);
    tasteMapCache
      .load(userId, window, fetchMap, (map) => {
        if (!cancelled) setData(map);
      })
      .then((map) => {
        if (cancelled) return;
        setData(map);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.warn('Could not draw the taste map', { window, err: err instanceof Error ? err.message : 'Unknown error' });
        setData(null);
        setError(err instanceof Error ? err.message : 'Could not draw your map');
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, window, reloadNonce, fetchMap, userId]);

  useEffect(() => {
    setTasteMapWindow(window);
  }, [window]);

  const setWindow = useCallback((next: TasteMapWindow): void => {
    setTasteMapWindow(next);
    setWindowState(next);
  }, []);
  const reload = useCallback((): void => {
    tasteMapCache.invalidate(userId, window);
    setReloadNonce((n) => n + 1);
  }, [window, userId]);

  const isBuilding = data?.status === 'building' && data.window === window;

  const selectedArtist = useMemo<TasteMapArtist | null>(() => {
    if (selection?.kind !== 'artist' || !data) return null;
    return data.artists.find((a) => a.key === selection.key) ?? null;
  }, [selection, data]);
  const selectedGenre = useMemo<TasteMapGenre | null>(() => {
    if (selection?.kind !== 'genre' || !data) return null;
    return data.genres.find((g) => g.name === selection.name) ?? null;
  }, [selection, data]);

  const sendFeedback = useCallback(
    async (kind: TasteFeedbackKind, name: string): Promise<void> => {
      if (!csrfToken) {
        setNotice({ tone: 'error', message: 'Sign in again to save that' });
        return;
      }
      try {
        await sendTasteFeedback({ kind, name }, csrfToken);
        tasteMapCache.invalidate(userId);
        if (kind === 'hide_artist') tasteHiddenStore.hide(userId, 'artist', name);
        if (kind === 'hide_genre') tasteHiddenStore.hide(userId, 'genre', name);
        setNotice({
          tone: 'ok',
          message:
            kind === 'hide_artist' || kind === 'hide_genre'
              ? `Discover will skip ${name}`
              : `Discover will lean toward ${name}`,
        });
        // Hides vanish from the map through the shared hidden set; only a lean needs a redraw.
        if (kind !== 'hide_artist' && kind !== 'hide_genre') setReloadNonce((n) => n + 1);
      } catch (err: unknown) {
        console.warn('Could not save taste feedback', { kind, err: err instanceof Error ? err.message : 'Unknown error' });
        setNotice({ tone: 'error', message: err instanceof Error ? err.message : 'Could not save that' });
      }
    },
    [csrfToken, userId],
  );

  return {
    window,
    setWindow,
    data,
    isLoading,
    error,
    reload,
    isBuilding,
    selection,
    setSelection,
    selectedArtist,
    selectedGenre,
    hiddenArtists,
    hiddenGenres,
    notice,
    sendFeedback,
  };
}
