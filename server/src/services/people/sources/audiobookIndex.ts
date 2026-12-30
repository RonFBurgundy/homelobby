import type { AudiobookItem } from '@homelobby/shared';
import type { AudiobookLibrarySource } from '../../bookLibrary/types.js';

const MAX_AUDIOBOOK_PAGES = 50;
const AUDIOBOOK_PAGE_SIZE = 100;
const AUDIOBOOK_INDEX_TTL_MS = 300_000;

interface CacheEntry {
  readonly expiresAt: number;
  readonly items: Promise<AudiobookItem[]>;
}

const cache = new WeakMap<AudiobookLibrarySource, CacheEntry>();

async function loadAudiobookIndex(
  listPage: NonNullable<AudiobookLibrarySource['listItemsPage']>,
): Promise<AudiobookItem[]> {
  const items: AudiobookItem[] = [];
  for (let page = 0; page < MAX_AUDIOBOOK_PAGES; page += 1) {
    const res = await listPage({ page, limit: AUDIOBOOK_PAGE_SIZE });
    items.push(...res.items);
    if (!res.hasMore) break;
  }
  return items;
}

/**
 * Returns the cached full-library audiobook scan for `source`, or `[]` when `listItemsPage`
 * is absent. Shared across people sources (authors, narrators) per `AudiobookLibrarySource`
 * instance.
 */
export function getAudiobookLibraryIndex(
  source: AudiobookLibrarySource,
  options?: {
    readonly now?: () => number;
    readonly onError?: (err: unknown) => void;
  },
): Promise<AudiobookItem[]> {
  const listPage = source.listItemsPage;
  if (!listPage) return Promise.resolve([]);
  const now = options?.now ?? Date.now;
  const existing = cache.get(source);
  if (existing && now() < existing.expiresAt) return existing.items;

  const items = loadAudiobookIndex(listPage);
  const entry: CacheEntry = { expiresAt: now() + AUDIOBOOK_INDEX_TTL_MS, items };
  cache.set(source, entry);
  items.catch((err: unknown) => {
    options?.onError?.(err);
    if (cache.get(source) === entry) cache.delete(source);
  });
  return items;
}
