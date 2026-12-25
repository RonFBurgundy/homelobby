import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SaveItemRequest, SavedItem } from '@homelobby/shared';
import { deleteSavedItem, fetchSavedItems, saveItem } from '../services';
import { messageOf } from './usePagedCatalog';

export interface UseSavedItemsOptions {
  readonly userId: number | null;
  readonly csrfToken?: string | null;
  /** Bump to reload the saved list. */
  readonly refreshKey?: number;
  /** Singular noun for messages, e.g. `podcast`; the plural is `${noun}s`. */
  readonly noun: string;
  /** Prefix for the console warning when the initial load fails, e.g. `PodcastsView`. */
  readonly logTag: string;
}

export interface UseSavedItemsResult {
  readonly saved: SavedItem[];
  readonly savedIds: ReadonlySet<string>;
  readonly error: string | null;
  readonly isSaved: (itemId: string) => boolean;
  /** Saves the item, or removes it when already saved. No-op without a CSRF token. */
  readonly toggle: (request: SaveItemRequest) => Promise<void>;
  readonly remove: (itemId: string) => Promise<void>;
}

export function keepKind(items: readonly SavedItem[], kind: string): SavedItem[] {
  return items.filter((entry) => entry.kind === kind);
}

/** The signed-in user's saved items of one kind, as the server last reported them. */
export function useSavedItems(kind: SaveItemRequest['kind'], options: UseSavedItemsOptions): UseSavedItemsResult {
  const { userId, csrfToken, refreshKey = 0, noun, logTag } = options;
  const [saved, setSaved] = useState<SavedItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (userId === null) {
      setSaved([]);
      return;
    }
    let cancelled = false;
    void fetchSavedItems()
      .then((items) => {
        if (!cancelled) setSaved(keepKind(items, kind));
      })
      .catch((err: unknown) => {
        if (!cancelled) console.warn(`[${logTag}] Failed to load saved ${noun}s:`, err);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, refreshKey, kind, noun, logTag]);

  const savedIds = useMemo(() => new Set(saved.map((entry) => entry.itemId)), [saved]);
  const isSaved = useCallback((itemId: string): boolean => savedIds.has(itemId), [savedIds]);

  const toggle = useCallback(
    async (request: SaveItemRequest): Promise<void> => {
      if (!csrfToken) return;
      setError(null);
      try {
        const items = savedIds.has(request.itemId)
          ? await deleteSavedItem(kind, request.itemId, csrfToken)
          : await saveItem(request, csrfToken);
        setSaved(keepKind(items, kind));
      } catch (err: unknown) {
        setError(messageOf(err, `Unable to update saved ${noun}s.`));
      }
    },
    [csrfToken, savedIds, kind, noun],
  );

  const remove = useCallback(
    async (itemId: string): Promise<void> => {
      if (!csrfToken) return;
      setError(null);
      try {
        setSaved(keepKind(await deleteSavedItem(kind, itemId, csrfToken), kind));
      } catch (err: unknown) {
        setError(messageOf(err, `Unable to remove saved ${noun}.`));
      }
    },
    [csrfToken, kind, noun],
  );

  return { saved, savedIds, error, isSaved, toggle, remove };
}
