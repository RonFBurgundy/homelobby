import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { KnownSavedItemKind, SaveItemRequest, SavedItem } from '@homelobby/shared';
import { SavedItemsContext } from '../actions/savedContext';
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

/**
 * The signed-in user's saved items of one kind. Reads and writes the `TitleActionsProvider` list so
 * pages and title windows never disagree; fetches its own copy only when no provider is mounted.
 */
export function useSavedItems(kind: KnownSavedItemKind, options: UseSavedItemsOptions): UseSavedItemsResult {
  const { userId, csrfToken, refreshKey = 0, noun, logTag } = options;
  const shared = useContext(SavedItemsContext);
  const hasShared = shared !== null;
  const [localSaved, setLocalSaved] = useState<SavedItem[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (hasShared) return;
    if (userId === null) {
      setLocalSaved([]);
      return;
    }
    let cancelled = false;
    void fetchSavedItems()
      .then((items) => {
        if (!cancelled) setLocalSaved(keepKind(items, kind));
      })
      .catch((err: unknown) => {
        if (!cancelled) console.warn(`[${logTag}] Failed to load saved ${noun}s:`, err);
      });
    return () => {
      cancelled = true;
    };
  }, [hasShared, userId, refreshKey, kind, noun, logTag]);

  // A page refresh (a new `refreshKey`) reloads the shared list; mounting does not.
  const seenRefreshKeyRef = useRef<number>(refreshKey);
  const reloadRef = useRef(shared?.reload);
  reloadRef.current = shared?.reload;
  useEffect(() => {
    if (seenRefreshKeyRef.current === refreshKey) return;
    seenRefreshKeyRef.current = refreshKey;
    void reloadRef.current?.();
  }, [refreshKey]);

  const sharedItems = shared?.items;
  const saved = useMemo(
    () => (sharedItems === undefined ? localSaved : keepKind(sharedItems, kind)),
    [sharedItems, localSaved, kind],
  );
  const savedIds = useMemo(() => new Set(saved.map((entry) => entry.itemId)), [saved]);
  const isSaved = useCallback((itemId: string): boolean => savedIds.has(itemId), [savedIds]);

  const toggle = useCallback(
    async (request: SaveItemRequest): Promise<void> => {
      if (!csrfToken) return;
      setActionError(null);
      try {
        if (shared !== null) {
          await shared.toggle({ ...request, kind });
          return;
        }
        const items = savedIds.has(request.itemId)
          ? await deleteSavedItem(kind, request.itemId, csrfToken)
          : await saveItem(request, csrfToken);
        setLocalSaved(keepKind(items, kind));
      } catch (err: unknown) {
        setActionError(messageOf(err, `Unable to update saved ${noun}s.`));
      }
    },
    [csrfToken, shared, savedIds, kind, noun],
  );

  const remove = useCallback(
    async (itemId: string): Promise<void> => {
      if (!csrfToken) return;
      setActionError(null);
      try {
        if (shared !== null) {
          await shared.remove(kind, itemId);
          return;
        }
        setLocalSaved(keepKind(await deleteSavedItem(kind, itemId, csrfToken), kind));
      } catch (err: unknown) {
        setActionError(messageOf(err, `Unable to remove saved ${noun}.`));
      }
    },
    [csrfToken, shared, kind, noun],
  );

  const error = actionError ?? shared?.loadError ?? null;

  return { saved, savedIds, error, isSaved, toggle, remove };
}
