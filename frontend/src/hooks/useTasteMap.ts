import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  TasteFeedbackKind,
  TasteMap,
  TasteMapArtist,
  TasteMapGenre,
  TasteMapWindow,
} from '@homelobby/shared';
import { fetchTasteMap, sendTasteFeedback } from '../services/musicTasteApi';
import { loadTasteMapUntilReady } from '../components/music/tasteMap/tasteMapLoader';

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
  /** Lowercased names and genres hidden this session; their lights and islands disappear at once. */
  readonly hiddenArtists: ReadonlySet<string>;
  readonly hiddenGenres: ReadonlySet<string>;
  readonly notice: TasteMapNotice | null;
  readonly sendFeedback: (kind: TasteFeedbackKind, name: string) => Promise<void>;
}

const normalizeName = (name: string): string => name.trim().toLowerCase();

/** Loads the taste map for Discover's Map view (one request per window, cached for the session) and holds the selection. */
export function useTasteMap(
  enabled: boolean,
  csrfToken: string | null,
  fetchMap: (window: TasteMapWindow) => Promise<TasteMap> = fetchTasteMap,
): UseTasteMapReturn {
  const [window, setWindowState] = useState<TasteMapWindow>('365d');
  const [data, setData] = useState<TasteMap | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState<TasteMapSelection | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [hiddenArtists, setHiddenArtists] = useState<ReadonlySet<string>>(new Set());
  const [hiddenGenres, setHiddenGenres] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<TasteMapNotice | null>(null);
  const cacheRef = useRef<Map<TasteMapWindow, TasteMap>>(new Map());

  useEffect(() => {
    if (!enabled) return;
    const cached = cacheRef.current.get(window);
    if (cached) {
      setData(cached);
      setError(null);
      setIsLoading(false);
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    loadTasteMapUntilReady({
      fetchMap,
      window,
      isCancelled: () => cancelled,
      onBuilding: (map) => setData(map),
    })
      .then((map) => {
        if (cancelled || !map) return;
        cacheRef.current.set(window, map);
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
  }, [enabled, window, reloadNonce, fetchMap]);

  const setWindow = useCallback((next: TasteMapWindow): void => setWindowState(next), []);
  const reload = useCallback((): void => {
    cacheRef.current.delete(window);
    setReloadNonce((n) => n + 1);
  }, [window]);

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
        cacheRef.current.clear();
        if (kind === 'hide_artist') setHiddenArtists((prev) => new Set(prev).add(normalizeName(name)));
        if (kind === 'hide_genre') setHiddenGenres((prev) => new Set(prev).add(normalizeName(name)));
        setNotice({
          tone: 'ok',
          message:
            kind === 'hide_artist' || kind === 'hide_genre'
              ? `Discover will skip ${name}`
              : `Discover will lean toward ${name}`,
        });
        setReloadNonce((n) => n + 1);
      } catch (err: unknown) {
        console.warn('Could not save taste feedback', { kind, err: err instanceof Error ? err.message : 'Unknown error' });
        setNotice({ tone: 'error', message: err instanceof Error ? err.message : 'Could not save that' });
      }
    },
    [csrfToken],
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
