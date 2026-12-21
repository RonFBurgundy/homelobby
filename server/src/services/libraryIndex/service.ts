import type Database from 'better-sqlite3';
import {
  normalizeCrossFormatAuthor,
  normalizeCrossFormatTitle,
  type LibraryFormatItem,
  type LibraryFormatsResponse,
  type LibraryGenre,
  type LibraryGenreItem,
} from '@homelobby/shared';
import { createLibraryIndexStore, type LibraryIndexStore } from './store.js';
import type { LibraryTitle, LibraryTitleSource, LibraryTitleSourceRegistry } from './types.js';

export const LIBRARY_INDEX_STARTUP_DELAY_MS = 30_000;
export const LIBRARY_INDEX_INTERVAL_MS = 6 * 60 * 60 * 1000;

export interface LibraryIndexLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface LibraryIndexService {
  /** Rebuilds one source (or every source of a format, or all). Single-flight per source. */
  refresh(filter?: { readonly format?: string; readonly sourceId?: string }): Promise<void>;
  /** Plain strings are title-only; items may carry authors, which must then agree with the index. */
  lookup(entries: ReadonlyArray<string | LibraryFormatItem>): LibraryFormatsResponse;
  listGenres(): LibraryGenre[];
  itemsForGenre(genre: string): LibraryGenreItem[];
  seriesByExternalId(sourceId: string): Map<string, string>;
  start(): void;
  stop(): Promise<void>;
}

export interface CreateLibraryIndexServiceOptions {
  readonly db: Database.Database;
  readonly sources: LibraryTitleSourceRegistry;
  readonly logger: LibraryIndexLogger;
  readonly startupDelayMs?: number;
  readonly intervalMs?: number;
  readonly now?: () => Date;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Unknown error';
}

export function createLibraryIndexService(options: CreateLibraryIndexServiceOptions): LibraryIndexService {
  const { sources, logger } = options;
  const store: LibraryIndexStore = createLibraryIndexStore(options.db);
  const now = options.now ?? (() => new Date());
  const inFlight = new Map<string, Promise<void>>();
  /** At most one queued rebuild per source, started when the running one finishes. */
  const followUps = new Map<string, Promise<void>>();
  let startTimer: NodeJS.Timeout | null = null;
  let intervalTimer: NodeJS.Timeout | null = null;
  let stopped = false;

  async function collect(source: LibraryTitleSource): Promise<LibraryTitle[]> {
    const titles: LibraryTitle[] = [];
    for await (const title of source.listAllTitles()) {
      titles.push(title);
    }
    return titles;
  }

  async function rebuild(source: LibraryTitleSource): Promise<void> {
    if (!source.isConfigured()) {
      store.clearSource(source.id);
      return;
    }
    const startedAt = Date.now();
    try {
      // Fully read before touching the DB so a mid-way failure keeps the previous rows.
      const titles = await collect(source);
      const count = store.replaceSource(source.id, source.format, titles, now().toISOString());
      logger.info(
        { source: source.id, format: source.format, indexed: count, durationMs: Date.now() - startedAt },
        'Library title index rebuilt',
      );
    } catch (err) {
      logger.warn(
        { source: source.id, format: source.format, err: errorMessage(err) },
        'Library title index rebuild failed; keeping previous rows',
      );
    }
  }

  function refreshSource(source: LibraryTitleSource): Promise<void> {
    const existing = inFlight.get(source.id);
    if (existing) {
      // The running rebuild may have read the library before this change, so it cannot satisfy
      // this request; queue exactly one follow-up that every request made meanwhile shares.
      const queued = followUps.get(source.id);
      if (queued) return queued;
      const start = (): Promise<void> => {
        followUps.delete(source.id);
        return refreshSource(source);
      };
      const followUp = existing.then(start, start);
      followUps.set(source.id, followUp);
      return followUp;
    }
    const run = rebuild(source).finally(() => {
      inFlight.delete(source.id);
    });
    inFlight.set(source.id, run);
    return run;
  }

  async function refresh(filter: { readonly format?: string; readonly sourceId?: string } = {}): Promise<void> {
    const targets = sources
      .list()
      .filter(
        (s) =>
          (filter.format === undefined || s.format === filter.format) &&
          (filter.sourceId === undefined || s.id === filter.sourceId),
      );
    await Promise.all(targets.map((s) => refreshSource(s)));
  }

  function lookup(entries: ReadonlyArray<string | LibraryFormatItem>): LibraryFormatsResponse {
    const items = entries.map((e): LibraryFormatItem => (typeof e === 'string' ? { title: e } : e));
    const matched = store.formatsForEntries(
      items.map((item) => ({
        normTitle: normalizeCrossFormatTitle(item.title),
        normAuthor: normalizeCrossFormatAuthor(item.authors ?? []),
      })),
    );
    const itemResults = matched.map((formats) => [...new Set(formats)].sort());
    const results: Record<string, string[]> = {};
    items.forEach((item, i) => {
      results[item.title] ??= itemResults[i] ?? [];
    });

    const states = store.states();
    const indexedAt: Record<string, string | null> = {};
    for (const format of new Set(sources.list().map((s) => s.format))) {
      const configured = sources.forFormat(format).filter((s) => s.isConfigured());
      const stamps = configured.map(
        (s) => states.find((st) => st.sourceId === s.id)?.indexedAt ?? null,
      );
      indexedAt[format] =
        configured.length === 0 || stamps.some((st) => st === null)
          ? null
          : ([...stamps].sort()[0] ?? null);
    }
    return { results, itemResults, indexedAt };
  }

  function runScheduled(): void {
    void refresh().catch((err: unknown) => {
      logger.warn({ err: errorMessage(err) }, 'Scheduled library index refresh failed');
    });
  }

  return {
    refresh,
    lookup,
    listGenres: () => store.listGenres(),
    itemsForGenre: (genre) => store.itemsForGenre(genre),
    seriesByExternalId: (sourceId) => store.seriesByExternalId(sourceId),
    start() {
      if (startTimer || intervalTimer) return;
      stopped = false;
      startTimer = setTimeout(() => {
        startTimer = null;
        if (!stopped) runScheduled();
      }, options.startupDelayMs ?? LIBRARY_INDEX_STARTUP_DELAY_MS);
      startTimer.unref();
      intervalTimer = setInterval(() => {
        if (!stopped) runScheduled();
      }, options.intervalMs ?? LIBRARY_INDEX_INTERVAL_MS);
      intervalTimer.unref();
    },
    async stop() {
      stopped = true;
      if (startTimer) clearTimeout(startTimer);
      if (intervalTimer) clearInterval(intervalTimer);
      startTimer = null;
      intervalTimer = null;
      while (inFlight.size > 0 || followUps.size > 0) {
        await Promise.allSettled([...inFlight.values(), ...followUps.values()]);
      }
    },
  };
}
