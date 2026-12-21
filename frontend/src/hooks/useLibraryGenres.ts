import { useCallback, useEffect, useState } from 'react';
import type { LibraryGenre, LibraryGenreItem } from '@homelobby/shared';
import { fetchLibraryGenreItems, fetchLibraryGenres } from '../services';

export interface UseLibraryGenresOptions {
  /** Only fetches while the Genres tab is active. */
  readonly enabled: boolean;
  /** Increment to force a reload of genres (and the selected genre's items, if any). */
  readonly refreshTick?: number;
}

export interface UseLibraryGenresResult {
  readonly genres: readonly LibraryGenre[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly selectedGenre: string | null;
  readonly items: readonly LibraryGenreItem[];
  readonly itemsLoading: boolean;
  readonly itemsError: string | null;
  readonly selectGenre: (genre: string) => void;
  readonly clearGenre: () => void;
}

/**
 * Loads indexed library genres when enabled (and on refresh) and fetches denormalised items
 * for the currently selected genre.
 */
export function useLibraryGenres({
  enabled,
  refreshTick = 0,
}: UseLibraryGenresOptions): UseLibraryGenresResult {
  const [genres, setGenres] = useState<LibraryGenre[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedGenre, setSelectedGenre] = useState<string | null>(null);
  const [items, setItems] = useState<LibraryGenreItem[]>([]);
  const [itemsLoading, setItemsLoading] = useState<boolean>(false);
  const [itemsError, setItemsError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) {
      setSelectedGenre(null);
      setItems([]);
      setItemsError(null);
      setItemsLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void fetchLibraryGenres()
      .then((list) => {
        if (!cancelled) {
          setGenres(list);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load library genres.');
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
  }, [enabled, refreshTick]);

  useEffect(() => {
    if (!enabled || selectedGenre === null) {
      setItems([]);
      setItemsLoading(false);
      setItemsError(null);
      return;
    }
    let cancelled = false;
    setItemsLoading(true);
    setItemsError(null);
    void fetchLibraryGenreItems(selectedGenre)
      .then((list) => {
        if (!cancelled) {
          setItems(list);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setItems([]);
          setItemsError(
            err instanceof Error ? err.message : `Unable to load titles for ${selectedGenre}.`,
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setItemsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, selectedGenre, refreshTick]);

  const selectGenre = useCallback((genre: string): void => {
    setSelectedGenre(genre);
  }, []);

  const clearGenre = useCallback((): void => {
    setSelectedGenre(null);
  }, []);

  return {
    genres,
    loading,
    error,
    selectedGenre,
    items,
    itemsLoading,
    itemsError,
    selectGenre,
    clearGenre,
  };
}
