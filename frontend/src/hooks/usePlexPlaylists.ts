import { useCallback, useEffect, useState } from 'react';
import type { PlexPlaylistItem, PlexPlaylistSummary } from '@homelobby/shared';
import { fetchPlexPlaylistItems, fetchPlexPlaylists } from '../services/trackseerrApi';

export interface UsePlexPlaylistsResult {
  readonly playlists: readonly PlexPlaylistSummary[];
  readonly selectedKey: string | null;
  readonly items: readonly PlexPlaylistItem[];
  readonly itemsLoading: boolean;
  readonly error: string | null;
  readonly select: (ratingKey: string) => void;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : 'Unable to load Plex playlists';
}

export function usePlexPlaylists(active: boolean): UsePlexPlaylistsResult {
  const [playlists, setPlaylists] = useState<readonly PlexPlaylistSummary[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [items, setItems] = useState<readonly PlexPlaylistItem[]>([]);
  const [itemsLoading, setItemsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!active) {
      return;
    }
    let cancelled = false;
    fetchPlexPlaylists()
      .then((result) => {
        if (!cancelled) {
          setPlaylists(result.configured ? result.playlists : []);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setPlaylists([]);
          setError(messageOf(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [active]);

  useEffect(() => {
    if (selectedKey === null) {
      return;
    }
    let cancelled = false;
    setItemsLoading(true);
    setItems([]);
    fetchPlexPlaylistItems(selectedKey)
      .then((result) => {
        if (!cancelled) {
          setItems(result.items);
          setItemsLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(messageOf(err));
          setItemsLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedKey]);

  const select = useCallback((ratingKey: string) => {
    setError(null);
    setSelectedKey((prev) => (prev === ratingKey ? null : ratingKey));
  }, []);

  return { playlists, selectedKey, items, itemsLoading, error, select };
}
