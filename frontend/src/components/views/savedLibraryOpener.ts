import type { AudiobookItem, BookItem } from '@homelobby/shared';
import type { MutableRefObject } from 'react';
import { fetchLibraryItem } from '../../services/libraryItemsApi';

type SavedSource =
  | { readonly sourceId: 'calibre-web'; readonly format: 'ebook'; readonly onOpen: (item: BookItem) => void }
  | { readonly sourceId: 'audiobookshelf'; readonly format: 'audiobook'; readonly onOpen: (item: AudiobookItem) => void };

export interface OpenSavedLibraryItemOptions {
  readonly target: SavedSource;
  readonly externalId: string;
  readonly latestReqIdRef: MutableRefObject<number>;
  readonly errorMessage: string;
  readonly logTag: string;
  readonly onErrorToast: (message: string) => void;
  readonly fetchItem?: typeof fetchLibraryItem;
}

/**
 * Fetches the full library item for a saved card and invokes `target.onOpen` when it matches,
 * ignoring stale responses if another open started while the request was in flight.
 */
export async function openSavedLibraryItem({
  target,
  externalId,
  latestReqIdRef,
  errorMessage,
  logTag,
  onErrorToast,
  fetchItem = fetchLibraryItem,
}: OpenSavedLibraryItemOptions): Promise<void> {
  const requestId = ++latestReqIdRef.current;
  try {
    const entry = await fetchItem(target.sourceId, externalId);
    if (latestReqIdRef.current !== requestId) {
      return;
    }
    if (entry?.format === 'ebook' && target.format === 'ebook') {
      target.onOpen(entry.item);
      return;
    }
    if (entry?.format === 'audiobook' && target.format === 'audiobook') {
      target.onOpen(entry.item);
      return;
    }
    onErrorToast(errorMessage);
  } catch (err: unknown) {
    if (latestReqIdRef.current !== requestId) {
      return;
    }
    console.warn(`${logTag} Failed to open saved item:`, err);
    onErrorToast(errorMessage);
  }
}
