import { useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import {
  LIBRARY_FORMATS_MAX_TITLES,
  LIBRARY_FORMATS_MAX_TITLE_LENGTH,
  normalizeCrossFormatAuthor,
  normalizeCrossFormatTitle,
  type LibraryFormatItem,
  type LibraryFormatsResponse,
} from '@homelobby/shared';
import { clampList } from '../lib/payloadLimits';
import { fetchLibraryFormats } from '../services/libraryIndexApi';

export const LIBRARY_FORMATS_DEBOUNCE_MS = 150;

/** Format ids the server index reports for the book libraries. */
export const EBOOK_FORMAT = 'ebook';
export const AUDIOBOOK_FORMAT = 'audiobook';

type FormatsFetcher = (items: readonly LibraryFormatItem[]) => Promise<LibraryFormatsResponse>;

/** A title to look up; plain strings are title-only, objects may carry authors for exact matching. */
export type LibraryFormatQuery = string | LibraryFormatItem;

/** Cache key: normalised title plus normalised first author (empty when unknown). */
export function libraryFormatKey(title: string, authors: readonly string[] = []): string {
  const normalized = normalizeCrossFormatTitle(title);
  if (normalized.length === 0) return '';
  const author = normalizeCrossFormatAuthor(authors);
  return author.length > 0 ? `${normalized}\u0000${author}` : normalized;
}

/** Cache key of an artist lookup; never collides with a title key. */
export function libraryArtistKey(name: string): string {
  const normalized = normalizeCrossFormatAuthor([name]);
  return normalized.length > 0 ? `\u0001${normalized}` : '';
}

/**
 * Session cache and batcher for the server library index. Titles are queued, debounced, and sent
 * in chunks; results are cached per normalised title so each title is looked up once.
 */
export class LibraryFormatsStore {
  private readonly cache = new Map<string, ReadonlySet<string>>();
  private readonly failed = new Set<string>();
  private readonly queued = new Map<string, LibraryFormatItem>();
  private readonly inflight = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private version = 0;

  constructor(
    private readonly fetcher: FormatsFetcher = (titles) => fetchLibraryFormats(titles),
    private readonly debounceMs: number = LIBRARY_FORMATS_DEBOUNCE_MS,
  ) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getVersion = (): number => this.version;

  /** Formats the index reported for a key from `libraryFormatKey` (empty until resolved). */
  formatsFor(key: string): ReadonlySet<string> {
    return this.cache.get(key) ?? EMPTY_FORMATS;
  }

  /** True only while a lookup for this key is queued or in flight. */
  isPending(key: string): boolean {
    return this.queued.has(key) || this.inflight.has(key);
  }

  /** Queue titles for lookup; already-known or in-flight entries are skipped. */
  request(queries: readonly LibraryFormatQuery[]): void {
    let added = false;
    for (const raw of queries) {
      const query: LibraryFormatItem = typeof raw === 'string' ? { title: raw } : raw;
      const sent = query.title.trim().slice(0, LIBRARY_FORMATS_MAX_TITLE_LENGTH).trim();
      if (sent.length === 0) continue;
      const authors = (query.authors ?? []).map((a) => a.trim()).filter((a) => a.length > 0);
      const artist = query.kind === 'artist';
      const normalized = artist ? libraryArtistKey(sent) : libraryFormatKey(sent, authors);
      if (
        normalized.length === 0 ||
        this.cache.has(normalized) ||
        this.queued.has(normalized) ||
        this.inflight.has(normalized)
      ) {
        continue;
      }
      this.failed.delete(normalized);
      // The key keeps the full author list; only what goes over the wire is clamped.
      const sentAuthors = clampList(authors, 10, LIBRARY_FORMATS_MAX_TITLE_LENGTH);
      const item: LibraryFormatItem = artist
        ? { title: sent, kind: 'artist' }
        : sentAuthors.length > 0
          ? { title: sent, authors: sentAuthors }
          : { title: sent };
      this.queued.set(normalized, item);
      added = true;
    }
    if (!added) return;
    if (this.timer === null) {
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.flush();
      }, this.debounceMs);
    }
    // Let subscribers see the new pending state immediately so request buttons never flash.
    this.version += 1;
    for (const listener of [...this.listeners]) listener();
  }

  async flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const entries = [...this.queued.entries()];
    this.queued.clear();
    if (entries.length === 0) return;
    for (const [normalized] of entries) this.inflight.add(normalized);

    const chunks: Array<Array<[string, LibraryFormatItem]>> = [];
    for (let i = 0; i < entries.length; i += LIBRARY_FORMATS_MAX_TITLES) {
      chunks.push(entries.slice(i, i + LIBRARY_FORMATS_MAX_TITLES));
    }
    await Promise.all(chunks.map((chunk) => this.lookupChunk(chunk)));
    this.version += 1;
    for (const listener of [...this.listeners]) listener();
  }

  private async lookupChunk(chunk: ReadonlyArray<readonly [string, LibraryFormatItem]>): Promise<void> {
    try {
      const response = await this.fetcher(chunk.map(([, item]) => item));
      chunk.forEach(([key, item], index) => {
        this.cache.set(key, new Set(response.itemResults[index] ?? response.results[item.title] ?? []));
      });
    } catch (err) {
      console.warn('[library-formats] cross-format lookup failed; using locally loaded titles', {
        titleCount: chunk.length,
        error: err instanceof Error ? err.message : String(err),
      });
      for (const [normalized] of chunk) this.failed.add(normalized);
    } finally {
      for (const [normalized] of chunk) this.inflight.delete(normalized);
    }
  }
}

const EMPTY_FORMATS: ReadonlySet<string> = new Set<string>();

/** Shared session store used by every view. */
export const libraryFormatsStore = new LibraryFormatsStore();

export interface LibraryFormatsLookup {
  /** True if the title is owned in `format`, per locally loaded titles or the server index. */
  /** With `kind: 'artist'`, `title` is an artist name and the answer is "owns anything by them". */
  readonly has: (title: string, format: string, authors?: readonly string[], kind?: 'artist') => boolean;
  /** True while a server lookup for this title is queued or in flight and local data does not already answer. */
  readonly isPending: (title: string, format: string, authors?: readonly string[]) => boolean;
  /** Queue a server lookup for a title (e.g. when its detail opens); no-op if already known. */
  readonly ensure: (title: string, authors?: readonly string[]) => void;
}

export type LocalFormatTitles = Readonly<Record<string, readonly string[]>>;

export function createLibraryFormatsLookup(
  store: LibraryFormatsStore,
  local: LocalFormatTitles,
): LibraryFormatsLookup {
  const localSets = new Map<string, Set<string>>();
  for (const [format, titles] of Object.entries(local)) {
    const set = new Set<string>();
    for (const title of titles) {
      const normalized = normalizeCrossFormatTitle(title);
      if (normalized.length > 0) set.add(normalized);
    }
    localSets.set(format, set);
  }
  const has = (
    title: string,
    format: string,
    authors: readonly string[] = [],
    kind?: 'artist',
  ): boolean => {
    if (kind === 'artist') return store.formatsFor(libraryArtistKey(title)).has(format);
    const normalized = normalizeCrossFormatTitle(title);
    if (normalized.length === 0) return false;
    return (
      (localSets.get(format)?.has(normalized) ?? false) ||
      store.formatsFor(libraryFormatKey(title, authors)).has(format)
    );
  };
  return {
    has,
    isPending: (title, format, authors = []) => {
      if (has(title, format, authors)) return false;
      return store.isPending(libraryFormatKey(title, authors));
    },
    ensure: (title, authors = []) => store.request([{ title, authors: [...authors] }]),
  };
}

export interface UseLibraryFormatsOptions {
  /** Titles (optionally with authors) to resolve against the server index; memoise the array. */
  readonly titles: readonly LibraryFormatQuery[];
  /** Titles already loaded locally, by format; memoise the object. */
  readonly local: LocalFormatTitles;
  readonly store?: LibraryFormatsStore;
}

export function useLibraryFormats({
  titles,
  local,
  store = libraryFormatsStore,
}: UseLibraryFormatsOptions): LibraryFormatsLookup {
  const version = useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);

  useLayoutEffect(() => {
    store.request(titles);
  }, [store, titles]);

  // `version` is intentionally a dependency: it changes whenever the store resolves titles.
  return useMemo(
    () => createLibraryFormatsLookup(store, local),
    [store, local, version],
  );
}
