import type Database from 'better-sqlite3';
import type { BookRequestRecord } from '@homelobby/shared';
import {
  getBookRequestById,
  getBookRequestLibraryCheckedAt,
  listOpenBookRequests,
  listUndeliveredAvailableBookRequests,
  markBookRequestAvailableNotified,
  type OpenBookRequest,
  markBookRequestAvailable,
  markBookRequestLibraryChecked,
} from '../db/bookRequests.js';
import type { AvailabilityCheckerRegistry } from './availability/index.js';

export interface BookReconcileLogger {
  warn(obj: object, msg: string): void;
}

export interface CreateBookReconcilerOptions {
  readonly db: Database.Database;
  /** The app's library checker registry; the reconciler never builds its own. */
  readonly checkers: AvailabilityCheckerRegistry;
  readonly logger: BookReconcileLogger;
  /**
   * Delivers the "available" notification for a request that flipped to available. Failures
   * (sync or async) are logged and never affect reconciliation; a request whose callback did
   * not resolve stays undelivered and is retried on the next reconcile pass, so the callback
   * must be idempotent (notification dedupe keys make it so).
   */
  readonly onAvailable?: (record: BookRequestRecord) => void | Promise<void>;
}

export interface BookReconciler {
  /** Checks at most MAX_RECONCILE_LOOKUPS library lookups for the open requests in the list. */
  reconcile(requests: ReadonlyArray<BookRequestRecord>): Promise<BookRequestRecord[]>;
  /** Sweeps every open request, batch by batch, until all have been attempted once. */
  reconcileAllOpen(): Promise<{ readonly checked: number; readonly available: number }>;
  /**
   * Marks one open request available because a fulfilment backend reports it fulfilled, and fires
   * the usual "available" delivery. False when the request is gone or no longer open.
   */
  confirmAvailable(requestId: number): Promise<boolean>;
  /** Resolves when all pending `onAvailable` callbacks have settled. */
  idle(): Promise<void>;
}

interface BatchResult {
  readonly requests: BookRequestRecord[];
  readonly attemptedIds: ReadonlySet<number>;
  readonly checkedIds: ReadonlySet<number>;
  readonly availableIds: ReadonlySet<number>;
  readonly providerFailures: ReadonlyMap<string, number>;
  readonly providerSuccesses: ReadonlyMap<string, number>;
}

type BatchInput = BookRequestRecord & { readonly libraryCheckedAt?: string | null };
type LibraryEntry = { title: string; authors: ReadonlyArray<string> };

const MAX_RECONCILE_LOOKUPS = 12;
/** Undelivered "available" notifications retried per reconcile pass. */
const RETRY_DELIVERY_BATCH = 50;
/** The lazy (page-load) path skips requests the library was checked for this recently. */
const LAZY_RECHECK_MS = 5 * 60 * 1000;
/** A sweep stops after this many consecutive failures from one provider. */
const MAX_CONSECUTIVE_PROVIDER_FAILURES = 5;

function toRecord(req: BatchInput): BookRequestRecord {
  const { libraryCheckedAt: _ignored, ...record } = req;
  return record;
}

function normalizeBookMatchText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const SERIES_MARKER = /(?:,\s*(?:[^,]*\s)?(?:book|vol(?:ume)?|part)\s*\d+|\s#\s*\d+).*$/i;
const GENERIC_SUBTITLE = /^(?:(?:a|an) (?:novel|thriller|memoir|mystery|novella|story|romance)\b|novel$)/;

interface TitleParts {
  /** Display text of the base title (articles un-sorted, no series tail). */
  readonly baseText: string;
  /** Normalized base without a leading article. */
  readonly base: string;
  /** Normalized subtitle ('' when absent or when it only named a series). */
  readonly subtitle: string;
}

function unsortArticle(text: string): string {
  const sorted = /^(.*?),\s*(the|a|an)$/i.exec(text.trim());
  return sorted?.[1] && sorted[2] ? `${sorted[2]} ${sorted[1]}` : text.trim();
}

/**
 * Splits a title into its base and subtitle. Parenthetical/bracketed segments
 * and series tails (`, Book N`, `#N`) are dropped; a subtitle that only names a
 * series ("Bobiverse, Book 1") counts as no subtitle.
 */
function splitTitle(value: string): TitleParts {
  const withoutBrackets = value.replace(/\s*[([][^)\]]*[)\]]/g, ' ');
  const sepIndex = withoutBrackets.search(/[:–—]/);
  const rawBase = sepIndex === -1 ? withoutBrackets : withoutBrackets.slice(0, sepIndex);
  const rawSubtitle = sepIndex === -1 ? '' : withoutBrackets.slice(sepIndex + 1);
  const baseText = unsortArticle(rawBase.replace(SERIES_MARKER, '').trim());
  const subtitleText = SERIES_MARKER.test(rawSubtitle) ? '' : rawSubtitle;
  const fallback = baseText.length >= 2 ? baseText : value.trim();
  return {
    baseText: fallback,
    base: stripLeadingArticle(normalizeBookMatchText(fallback)),
    subtitle: normalizeBookMatchText(subtitleText),
  };
}

/** Provider search text: the title without parentheticals, subtitle or series tail. */
function primaryTitleText(value: string): string {
  return splitTitle(value).baseText;
}

function stripLeadingArticle(normalized: string): string {
  const stripped = normalized.replace(/^(?:the|a|an) /, '');
  return stripped.length >= 2 ? stripped : normalized;
}

function primaryNormalizedTitle(value: string): string {
  return splitTitle(value).base;
}

function subtitlesCompatible(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length === 0) return GENERIC_SUBTITLE.test(b);
  if (b.length === 0) return GENERIC_SUBTITLE.test(a);
  return false;
}

function extractPrimarySurname(authors: ReadonlyArray<string>): string | null {
  const first = authors[0]?.trim();
  if (!first) return null;
  const tokens = normalizeBookMatchText(first).split(/\s+/).filter((t) => t.length > 0);
  const last = tokens[tokens.length - 1];
  return last && last.length >= 2 ? last : null;
}

function matchesLibraryEntry(
  req: BookRequestRecord,
  candidateTitle: string,
  candidateAuthors: ReadonlyArray<string>,
): boolean {
  const reqParts = splitTitle(req.title);
  const candParts = splitTitle(candidateTitle);
  if (reqParts.base.length === 0 || candParts.base.length === 0) {
    return false;
  }
  const titleMatches =
    reqParts.base === candParts.base && subtitlesCompatible(reqParts.subtitle, candParts.subtitle);
  if (!titleMatches) {
    return false;
  }

  const reqSurname = extractPrimarySurname(req.authors);
  if (!reqSurname) {
    return true;
  }
  if (candidateAuthors.length === 0) {
    return true;
  }
  const normalizedAuthors = candidateAuthors.map((a) => normalizeBookMatchText(a)).join(' ');
  return normalizedAuthors.includes(reqSurname);
}

export function createBookReconciler(options: CreateBookReconcilerOptions): BookReconciler {
  const { logger } = options;
  const { checkers } = options;
  const pendingCallbacks = new Set<Promise<void>>();
  const inflightLookups = new Map<string, Promise<ReadonlyArray<LibraryEntry> | null>>();

  const deliveringIds = new Set<number>();

  function fireOnAvailable(record: BookRequestRecord): void {
    const { onAvailable } = options;
    if (!onAvailable) return;
    if (deliveringIds.has(record.id)) return;
    deliveringIds.add(record.id);
    const task = (async (): Promise<void> => {
      try {
        await onAvailable(record);
        markBookRequestAvailableNotified(options.db, record.id);
      } catch (err) {
        logger.warn(
          { requestId: record.id, err: err instanceof Error ? err.message : 'unknown error' },
          'Book availability callback failed',
        );
      }
    })().finally(() => {
      deliveringIds.delete(record.id);
      pendingCallbacks.delete(task);
    });
    pendingCallbacks.add(task);
  }

  /** Re-fires the notification for requests that flipped to available but were never delivered. */
  function retryUndelivered(): void {
    if (!options.onAvailable) return;
    for (const record of listUndeliveredAvailableBookRequests(options.db, RETRY_DELIVERY_BATCH)) {
      fireOnAvailable(record);
    }
  }

  async function runBatch(
    requests: ReadonlyArray<BatchInput>,
    throttle: boolean,
  ): Promise<BatchResult> {
    const empty: BatchResult = {
      requests: requests.map(toRecord),
      attemptedIds: new Set(),
      checkedIds: new Set(),
      availableIds: new Set(),
      providerFailures: new Map(),
      providerSuccesses: new Map(),
    };
    const openRequests = requests.filter(
      (r) => r.status === 'pending' || r.status === 'approved',
    );
    if (openRequests.length === 0) {
      return empty;
    }

    if (!openRequests.some((r) => checkers.forKind(r.kind).length > 0)) {
      return empty;
    }

    let lookups = 0;
    const providerFailures = new Map<string, number>();
    const providerSuccesses = new Map<string, number>();
    const bump = (map: Map<string, number>, key: string): void => {
      map.set(key, (map.get(key) ?? 0) + 1);
    };

    const availableIds = new Set<number>();
    const checkedIds = new Set<number>();
    const attemptedIds = new Set<number>();

    // Fair budget: least recently checked first (never-checked first), so open
    // requests absent from the library cannot starve older ones.
    const checkedAt = new Map<number, string | null>();
    const unknownIds: number[] = [];
    for (const r of openRequests) {
      if (r.libraryCheckedAt === undefined) unknownIds.push(r.id);
      else checkedAt.set(r.id, r.libraryCheckedAt);
    }
    if (unknownIds.length > 0) {
      for (const [id, at] of getBookRequestLibraryCheckedAt(options.db, unknownIds)) {
        checkedAt.set(id, at);
      }
    }
    const recheckBefore = new Date(Date.now() - LAZY_RECHECK_MS).toISOString();
    const ordered = openRequests
      .filter((r) => {
        if (!throttle) return true;
        const at = checkedAt.get(r.id) ?? null;
        return at === null || at < recheckBefore;
      })
      .sort((a, b) => {
        const ta = checkedAt.get(a.id) ?? '';
        const tb = checkedAt.get(b.id) ?? '';
        if (ta !== tb) return ta < tb ? -1 : 1;
        return a.id - b.id;
      });

    const lookup = (
      provider: string,
      req: BookRequestRecord,
      run: () => Promise<ReadonlyArray<LibraryEntry>>,
    ): Promise<ReadonlyArray<LibraryEntry> | null> =>
      run()
        .then((entries) => {
          bump(providerSuccesses, provider);
          return entries;
        })
        .catch((err: unknown) => {
          bump(providerFailures, provider);
          logger.warn(
            {
              provider,
              checker: provider,
              requestId: req.id,
              err: err instanceof Error ? err.message : 'unknown error',
            },
            'Book library lookup failed during request reconcile',
          );
          return null;
        });

    // One in-flight lookup per (checker id, query), shared across concurrent calls.
    const shared = (
      checkerId: string,
      key: string,
      start: () => Promise<ReadonlyArray<LibraryEntry> | null>,
    ): Promise<ReadonlyArray<LibraryEntry> | null> | null => {
      const mapKey = `${checkerId}:${key}`;
      const existing = inflightLookups.get(mapKey);
      if (existing) return existing;
      if (lookups >= MAX_RECONCILE_LOOKUPS) return null;
      lookups += 1;
      const created = start().finally(() => {
        inflightLookups.delete(mapKey);
      });
      inflightLookups.set(mapKey, created);
      return created;
    };

    const updates = new Map<number, BookRequestRecord>();
    const flipped: BookRequestRecord[] = [];
    const tasks: Array<Promise<void>> = [];
    for (const req of ordered) {
      const key = primaryNormalizedTitle(req.title);
      if (key.length === 0) continue;
      const query = primaryTitleText(req.title);

      const promises: Array<Promise<ReadonlyArray<LibraryEntry> | null>> = [];
      for (const checker of checkers.forKind(req.kind)) {
        const promise = shared(checker.id, key, () =>
          lookup(checker.id, req, () => checker.search(query)),
        );
        if (promise !== null) promises.push(promise);
      }
      if (promises.length === 0) continue;

      attemptedIds.add(req.id);
      tasks.push(
        Promise.all(promises).then((results) => {
          const answered = results.filter((r): r is ReadonlyArray<LibraryEntry> => r !== null);
          if (answered.length === 0) return;
          checkedIds.add(req.id);
          if (answered.some((matches) => matches.some((m) => matchesLibraryEntry(req, m.title, m.authors)))) {
            const didFlip = markBookRequestAvailable(options.db, req.id);
            if (didFlip) {
              availableIds.add(req.id);
              flipped.push(toRecord(req));
            } else {
              const current = getBookRequestById(options.db, req.id);
              if (current) updates.set(req.id, current);
            }
          }
        }),
      );
    }
    await Promise.all(tasks);
    markBookRequestLibraryChecked(options.db, [...checkedIds]);

    const updatedAt = new Date().toISOString();
    for (const req of flipped) {
      fireOnAvailable({ ...req, status: 'available', updatedAt });
    }

    const result = requests.map((req): BookRequestRecord => {
      if (availableIds.has(req.id)) return { ...toRecord(req), status: 'available', updatedAt };
      return updates.get(req.id) ?? toRecord(req);
    });
    return {
      requests: result,
      attemptedIds,
      checkedIds,
      availableIds,
      providerFailures,
      providerSuccesses,
    };
  }

  return {
    async reconcile(requests): Promise<BookRequestRecord[]> {
      return (await runBatch(requests, true)).requests;
    },
    async reconcileAllOpen(): Promise<{ checked: number; available: number }> {
      retryUndelivered();
      let pending: OpenBookRequest[] = listOpenBookRequests(options.db);
      let checked = 0;
      let available = 0;
      const consecutiveFailures = new Map<string, number>();
      // Each batch removes every request it attempted, so the loop strictly shrinks.
      while (pending.length > 0) {
        const batch = await runBatch(pending, false);
        if (batch.attemptedIds.size === 0) break;
        checked += batch.checkedIds.size;
        available += batch.availableIds.size;
        pending = pending.filter((r) => !batch.attemptedIds.has(r.id));

        let failingProvider: string | null = null;
        for (const [provider, failures] of batch.providerFailures) {
          const total =
            (batch.providerSuccesses.get(provider) ?? 0) > 0
              ? 0
              : (consecutiveFailures.get(provider) ?? 0) + failures;
          consecutiveFailures.set(provider, total);
          if (total >= MAX_CONSECUTIVE_PROVIDER_FAILURES) failingProvider = provider;
        }
        for (const [provider, successes] of batch.providerSuccesses) {
          if (successes > 0 && !batch.providerFailures.has(provider)) {
            consecutiveFailures.set(provider, 0);
          }
        }
        if (failingProvider !== null) {
          logger.warn(
            { provider: failingProvider, skipped: pending.length },
            'Book reconcile sweep aborted after repeated provider failures',
          );
          break;
        }
      }
      return { checked, available };
    },
    async confirmAvailable(requestId: number): Promise<boolean> {
      if (!markBookRequestAvailable(options.db, requestId)) return false;
      const record = getBookRequestById(options.db, requestId);
      if (record) fireOnAvailable(record);
      return true;
    },
    async idle(): Promise<void> {
      while (pendingCallbacks.size > 0) {
        await Promise.allSettled([...pendingCallbacks]);
      }
    },
  };
}
