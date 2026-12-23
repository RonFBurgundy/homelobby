import type {
  AuthUser,
  CollectionGapContentType,
  CollectionGapSourceStatus,
  CollectionGapsResponse,
  SeriesGap,
} from '@homelobby/shared';
import {
  CollectionGapUnavailableError,
  type CollectionGapListing,
  type CollectionGapLogger,
  type CollectionGapSource,
  type CollectionGapSourceRegistry,
} from './types.js';

/** A built report is reused this long, so page loads never trigger an upstream rebuild. */
export const COLLECTION_GAPS_TTL_MS = 30 * 60_000;
/** A partial report (series still being looked up) is re-asked sooner so it can finish. */
export const COLLECTION_GAPS_PENDING_TTL_MS = 60_000;
/** A failure is remembered briefly so a down or too-old upstream is not hammered by every poll. */
export const COLLECTION_GAPS_FAILURE_TTL_MS = 2 * 60_000;

const GENERIC_FAILURE = 'The source could not be reached right now.';
const MAX_SERIES = 600;

export interface CollectionGapsService {
  /** Cached gaps for `user`, limited to formats the user may use. Starts a background build when cold. */
  get(user: AuthUser): CollectionGapsResponse;
  /** Drops the cache and rebuilds in the background. False when no configured source matches. */
  refresh(sourceId?: string): boolean;
}

export interface CreateCollectionGapsServiceOptions {
  readonly sources: CollectionGapSourceRegistry;
  /** Whether `user` may use the format (the `books` / `audiobooks` feature gate). */
  readonly canSee: (user: AuthUser, contentType: CollectionGapContentType) => boolean;
  /** Provider ids Home Lobby itself already has an open request for. */
  readonly requestedIds: (contentType: CollectionGapContentType) => ReadonlySet<string>;
  readonly logger: CollectionGapLogger;
  readonly now?: () => number;
}

type Entry =
  | { readonly kind: 'ready'; readonly listing: CollectionGapListing; readonly expiresAt: number }
  | { readonly kind: 'failed'; readonly reason: string; readonly expiresAt: number };

export function createCollectionGapsService(
  options: CreateCollectionGapsServiceOptions,
): CollectionGapsService {
  const { sources, canSee, requestedIds, logger } = options;
  const now = options.now ?? Date.now;
  const entries = new Map<string, Entry>();
  const inFlight = new Map<string, Promise<void>>();

  function build(source: CollectionGapSource, refresh: boolean): Promise<void> {
    const running = inFlight.get(source.id);
    if (running) return running;
    const task = source
      .list(refresh ? { refresh: true } : {})
      .then((listing) => {
        const ttl = listing.pending > 0 ? COLLECTION_GAPS_PENDING_TTL_MS : COLLECTION_GAPS_TTL_MS;
        entries.set(source.id, { kind: 'ready', listing, expiresAt: now() + ttl });
      })
      .catch((err: unknown) => {
        const expiresAt = now() + COLLECTION_GAPS_FAILURE_TTL_MS;
        if (err instanceof CollectionGapUnavailableError) {
          entries.set(source.id, { kind: 'failed', reason: err.reason, expiresAt });
          return;
        }
        logger.warn(
          { sourceId: source.id, err: err instanceof Error ? err.message : 'Unknown error' },
          'Collection gap source failed',
        );
        // A transient failure keeps the last good report on screen rather than replacing it.
        const previous = entries.get(source.id);
        entries.set(
          source.id,
          previous?.kind === 'ready'
            ? { ...previous, expiresAt }
            : { kind: 'failed', reason: GENERIC_FAILURE, expiresAt },
        );
      })
      .finally(() => {
        inFlight.delete(source.id);
      });
    inFlight.set(source.id, task);
    return task;
  }

  function visibleGaps(
    source: CollectionGapSource,
    gaps: readonly SeriesGap[],
    user: AuthUser,
  ): SeriesGap[] {
    const result: SeriesGap[] = [];
    const requested = new Map<CollectionGapContentType, ReadonlySet<string>>();
    for (const gap of gaps) {
      if (!canSee(user, gap.contentType)) continue;
      let ids = requested.get(gap.contentType);
      if (!ids) {
        ids = requestedIds(gap.contentType);
        requested.set(gap.contentType, ids);
      }
      const known = ids;
      const missing = gap.missing.map((volume) =>
        volume.requested || !known.has(volume.providerId) ? volume : { ...volume, requested: true },
      );
      if (missing.length === 0) continue;
      result.push({ ...gap, sourceId: source.id, missing });
      if (result.length >= MAX_SERIES) break;
    }
    return result;
  }

  return {
    get(user) {
      const statuses: CollectionGapSourceStatus[] = [];
      const series: SeriesGap[] = [];
      let pending = 0;
      let generatedAt: string | null = null;
      for (const source of sources.configured()) {
        const entry = entries.get(source.id);
        const fresh = entry !== undefined && entry.expiresAt > now();
        if (!fresh) void build(source, false);
        if (entry?.kind === 'ready') {
          statuses.push({ id: source.id, label: source.label, state: 'ready', reason: null });
          series.push(...visibleGaps(source, entry.listing.gaps, user));
          pending += entry.listing.pending;
          if (entry.listing.generatedAt && (!generatedAt || entry.listing.generatedAt > generatedAt)) {
            generatedAt = entry.listing.generatedAt;
          }
        } else if (entry?.kind === 'failed' && fresh) {
          statuses.push({ id: source.id, label: source.label, state: 'unavailable', reason: entry.reason });
        } else {
          statuses.push({ id: source.id, label: source.label, state: 'loading', reason: null });
        }
      }
      return { sources: statuses, series, pending, generatedAt };
    },
    refresh(sourceId) {
      const targets = sources.configured().filter((s) => sourceId === undefined || s.id === sourceId);
      if (targets.length === 0) return false;
      for (const source of targets) {
        if (inFlight.has(source.id)) continue;
        entries.delete(source.id);
        void build(source, true);
      }
      return true;
    },
  };
}
