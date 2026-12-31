import type Database from 'better-sqlite3';
import {
  normalizeCrossFormatAuthor,
  normalizeCrossFormatTitle,
  requestMatchAuthorKey,
  type LibraryFormatItem,
  type LibraryFormatMatch,
  type LibraryFormatsResponse,
  type LibraryGenre,
  type LibraryGenreItem,
} from '@homelobby/shared';
import type { BookMetadataProvider } from '../../providers/index.js';
import {
  createLibraryIndexStore,
  type IndexedSeriesEntry,
  type LibraryIndexStore,
} from './store.js';
import type { LibraryTitle, LibraryTitleSource, LibraryTitleSourceRegistry } from './types.js';

export const LIBRARY_INDEX_STARTUP_DELAY_MS = 30_000;
export const LIBRARY_INDEX_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const CALIBRE_MAX_ENRICH = 150;
export const ENRICH_CONCURRENCY = 3;
export const ENRICH_NO_MATCH_RETRY_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_CONSECUTIVE_ENRICH_FAILURES = 5;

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
  seriesByExternalId(sourceId: string): Map<string, IndexedSeriesEntry>;
  titleFor(sourceId: string, externalId: string): string | null;
  recordFor(sourceId: string, externalId: string): unknown | null;
  start(): void;
  stop(): Promise<void>;
  /** Resolves once background series enrichment has finished. */
  idle(): Promise<void>;
}

export interface CreateLibraryIndexServiceOptions {
  readonly db: Database.Database;
  readonly sources: LibraryTitleSourceRegistry;
  readonly logger: LibraryIndexLogger;
  readonly bookMetadata?: BookMetadataProvider;
  readonly maxEnrichAttempts?: number;
  readonly maxConsecutiveEnrichFailures?: number;
  readonly enrichConcurrency?: number;
  readonly noMatchRetryMs?: number;
  readonly startupDelayMs?: number;
  readonly intervalMs?: number;
  readonly now?: () => Date;
  /** Called after a source's index rows are replaced or cleared. */
  readonly onRebuild?: (info: { readonly sourceId: string; readonly format: string }) => void;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Unknown error';
}

export function createLibraryIndexService(options: CreateLibraryIndexServiceOptions): LibraryIndexService {
  const { sources, logger, bookMetadata } = options;
  const maxEnrichAttempts = options.maxEnrichAttempts ?? CALIBRE_MAX_ENRICH;
  const maxConsecutiveEnrichFailures =
    options.maxConsecutiveEnrichFailures ?? MAX_CONSECUTIVE_ENRICH_FAILURES;
  const enrichConcurrency = Math.max(1, options.enrichConcurrency ?? ENRICH_CONCURRENCY);
  const noMatchRetryMs = options.noMatchRetryMs ?? ENRICH_NO_MATCH_RETRY_MS;
  const store: LibraryIndexStore = createLibraryIndexStore(options.db, logger);
  const now = options.now ?? (() => new Date());
  const inFlight = new Map<string, Promise<void>>();
  /** At most one queued rebuild per source, started when the running one finishes. */
  const followUps = new Map<string, Promise<void>>();
  /** Background series enrichment per source; sweeps never wait on it. */
  const enrichments = new Map<string, Promise<void>>();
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

  function isEnrichable(): boolean {
    return (
      !!bookMetadata &&
      bookMetadata.shelfmarkUrl !== null &&
      bookMetadata.shelfmarkUrl !== '' &&
      maxEnrichAttempts > 0
    );
  }

  function titleKeyOf(title: LibraryTitle): string {
    return `${normalizeCrossFormatTitle(title.title)}\0${normalizeCrossFormatAuthor(title.authors)}`;
  }

  function hasFullSeries(title: LibraryTitle): boolean {
    return (
      (title.seriesName?.trim() ?? '').length > 0 &&
      typeof title.seriesPosition === 'number' &&
      Number.isInteger(title.seriesPosition)
    );
  }

  /** Fills only the series gaps; Calibre's own values always win. */
  function mergeSeries(
    title: LibraryTitle,
    name: string | null,
    position: number | null,
  ): LibraryTitle {
    const hasName = (title.seriesName?.trim() ?? '').length > 0;
    const hasPosition =
      typeof title.seriesPosition === 'number' && Number.isInteger(title.seriesPosition);
    const matchedName = name?.trim() ?? '';
    return {
      ...title,
      seriesName: hasName ? title.seriesName : matchedName.length > 0 ? matchedName : (title.seriesName ?? null),
      seriesPosition: hasPosition ? title.seriesPosition : position,
    };
  }

  function canEnrich(source: LibraryTitleSource): boolean {
    return source.format === 'ebook' && isEnrichable();
  }

  /** Applies remembered lookup results so a sweep never loses series data it already fetched. */
  function applyCachedSeries(
    source: LibraryTitleSource,
    titles: readonly LibraryTitle[],
  ): LibraryTitle[] {
    if (!canEnrich(source)) return [...titles];
    const lookups = store.seriesLookups(source.id);
    return titles.map((title) => {
      const cached = lookups.get(title.externalId);
      if (!cached || cached.outcome !== 'matched' || cached.titleKey !== titleKeyOf(title)) return title;
      return hasFullSeries(title) ? title : mergeSeries(title, cached.seriesName, cached.seriesPosition);
    });
  }

  /**
   * Looks up missing series data after the index is saved. Bounded per sweep, a few in flight at
   * once, remembers every outcome so later sweeps skip what was already asked.
   */
  async function enrichSeriesMetadata(
    source: LibraryTitleSource,
    titles: readonly LibraryTitle[],
  ): Promise<void> {
    if (!canEnrich(source) || !bookMetadata) return;
    const provider = bookMetadata;
    const lookups = store.seriesLookups(source.id);
    const nowMs = now().getTime();
    let cachedSkips = 0;
    const pending: LibraryTitle[] = [];
    for (const title of titles) {
      if (hasFullSeries(title)) continue;
      if (normalizeCrossFormatTitle(title.title).length === 0) continue;
      const cached = lookups.get(title.externalId);
      if (cached && cached.titleKey === titleKeyOf(title)) {
        const age = nowMs - Date.parse(cached.lookedUpAt);
        if (cached.outcome === 'matched' || !(age >= noMatchRetryMs)) {
          cachedSkips += 1;
          continue;
        }
      }
      pending.push(title);
    }

    const budget = pending.slice(0, maxEnrichAttempts);
    if (pending.length > budget.length) {
      logger.warn(
        { source: source.id, maxEnrich: maxEnrichAttempts, remaining: pending.length - budget.length },
        'Library series metadata enrichment hit attempt cap; remaining titles continue next sweep',
      );
    }

    let next = 0;
    let started = 0;
    let matched = 0;
    let consecutiveFailures = 0;
    let totalFailures = 0;
    let aborted = false;

    async function worker(): Promise<void> {
      while (!aborted && !stopped) {
        const title = budget[next];
        next += 1;
        if (!title) return;
        started += 1;
        const normTitle = normalizeCrossFormatTitle(title.title);
        const firstAuthor = title.authors[0]?.trim() ?? '';
        const query =
          firstAuthor.length > 0 ? `${title.title.trim()} ${firstAuthor}` : title.title.trim();
        try {
          const res = await provider.search(query);
          consecutiveFailures = 0;
          const match = res.results.find((candidate) => {
            const candidateNorm = normalizeCrossFormatTitle(candidate.title);
            return candidateNorm.length > 0 && candidateNorm === normTitle;
          });
          const matchedName = match?.seriesName?.trim() ?? '';
          const matchedPosition =
            typeof match?.seriesPosition === 'number' && Number.isInteger(match.seriesPosition)
              ? match.seriesPosition
              : null;
          const useful = match !== undefined && (matchedName.length > 0 || matchedPosition !== null);
          const stamp = now().toISOString();
          store.saveSeriesLookup(source.id, title.externalId, {
            titleKey: titleKeyOf(title),
            outcome: useful ? 'matched' : 'none',
            seriesName: useful && matchedName.length > 0 ? matchedName : null,
            seriesPosition: useful ? matchedPosition : null,
            lookedUpAt: stamp,
          });
          if (useful) {
            matched += 1;
            const merged = mergeSeries(title, matchedName, matchedPosition);
            const name = merged.seriesName?.trim() ?? '';
            if (name.length > 0) {
              store.upsertSeries(
                source.id,
                title.externalId,
                { name, position: merged.seriesPosition ?? null },
                stamp,
              );
            }
          }
        } catch (err) {
          consecutiveFailures += 1;
          totalFailures += 1;
          logger.warn(
            {
              source: source.id,
              externalId: title.externalId,
              consecutiveFailures,
              err: errorMessage(err),
            },
            'Book metadata series enrichment lookup failed; skipping title',
          );
          if (consecutiveFailures >= maxConsecutiveEnrichFailures && !aborted) {
            logger.warn(
              {
                source: source.id,
                consecutiveFailures,
                totalFailures,
                remaining: budget.length - next,
              },
              'Aborting library series metadata enrichment after repeated failures',
            );
            aborted = true;
          }
        }
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(enrichConcurrency, budget.length) }, () => worker()),
    );
    logger.info(
      {
        source: source.id,
        looked_up: started,
        matched,
        cached_skips: cachedSkips,
        remaining: pending.length - started,
      },
      'Library series metadata enrichment finished',
    );
  }

  /** Runs enrichment in the background, one at a time per source, never delaying the sweep. */
  function scheduleEnrichment(source: LibraryTitleSource, titles: readonly LibraryTitle[]): void {
    if (stopped || !canEnrich(source) || enrichments.has(source.id)) return;
    const run = enrichSeriesMetadata(source, titles)
      .catch((err: unknown) => {
        logger.warn(
          { source: source.id, err: errorMessage(err) },
          'Library series metadata enrichment failed',
        );
      })
      .finally(() => {
        enrichments.delete(source.id);
      });
    enrichments.set(source.id, run);
  }

  async function rebuild(source: LibraryTitleSource): Promise<void> {
    if (!source.isConfigured()) {
      store.clearSource(source.id);
      notifyRebuilt(source);
      return;
    }
    const startedAt = Date.now();
    try {
      // Fully read before touching the DB so a mid-way failure keeps the previous rows.
      const collected = await collect(source);
      if (collected.length === 0 && store.sourceRowCount(source.id) > 0) {
        // An empty sweep over a source that had rows is far more likely a broken feed than a
        // library that was emptied; never wipe the index for it.
        logger.warn(
          { source: source.id, format: source.format },
          'Library index sweep returned no items; keeping previous rows',
        );
        return;
      }
      const titles = applyCachedSeries(source, collected);
      const count = store.replaceSource(source.id, source.format, titles, now().toISOString());
      logger.info(
        { source: source.id, format: source.format, indexed: count, durationMs: Date.now() - startedAt },
        'Library title index rebuilt',
      );
      notifyRebuilt(source);
      scheduleEnrichment(source, titles);
    } catch (err) {
      logger.warn(
        { source: source.id, format: source.format, err: errorMessage(err) },
        'Library title index rebuild failed; keeping previous rows',
      );
    }
  }

  function notifyRebuilt(source: LibraryTitleSource): void {
    if (!options.onRebuild) return;
    try {
      options.onRebuild({ sourceId: source.id, format: source.format });
    } catch (err) {
      logger.warn(
        { source: source.id, format: source.format, err: errorMessage(err) },
        'Library index rebuild callback failed',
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
    const rawMatches = store.matchesForEntries(
      items.map((item) =>
        item.kind === 'artist'
          ? {
              kind: item.kind,
              normTitle: '',
              normAuthor: normalizeCrossFormatAuthor([item.title]),
              authorKey: requestMatchAuthorKey([item.title]),
            }
          : {
              normTitle: normalizeCrossFormatTitle(item.title),
              normAuthor: normalizeCrossFormatAuthor(item.authors ?? []),
              refs: item.refs,
            },
      ),
    );
    const itemMatches = rawMatches.map((matches) => {
      const seen = new Set<string>();
      const deduped: LibraryFormatMatch[] = [];
      for (const match of matches) {
        const key = `${match.format}\0${match.sourceId}\0${match.externalId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        deduped.push(match);
      }
      return deduped;
    });
    const itemResults = itemMatches.map((matches) =>
      [...new Set(matches.map((m) => m.format))].sort(),
    );
    const results: Record<string, string[]> = {};
    items.forEach((item, i) => {
      if (item.kind !== 'artist') results[item.title] ??= itemResults[i] ?? [];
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
    return { results, itemResults, itemMatches, indexedAt };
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
    titleFor: (sourceId, externalId) => store.titleFor(sourceId, externalId),
    recordFor: (sourceId, externalId) => store.recordFor(sourceId, externalId),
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
      while (inFlight.size > 0 || followUps.size > 0 || enrichments.size > 0) {
        await Promise.allSettled([
          ...inFlight.values(),
          ...followUps.values(),
          ...enrichments.values(),
        ]);
      }
    },
    async idle() {
      while (enrichments.size > 0) {
        await Promise.allSettled([...enrichments.values()]);
      }
    },
  };
}
