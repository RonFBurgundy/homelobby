import type Database from 'better-sqlite3';
import type {
  AuthUser,
  MediaRequestType,
  SeerrMediaDetail,
  SeerrMediaItem,
  WatchlistMutation,
  WatchlistResponse,
} from '@homelobby/shared';
import {
  addWatchlistItem,
  hasWatchlistImport,
  listWatchlistItems,
  recordWatchlistImport,
  removeWatchlistItem,
} from '../../db/watchlistItems.js';
import { recordActivityEvent } from '../../db/activityEvents.js';
import type { MediaAvailabilityService } from '../mediaAvailability/service.js';
import type { MediaBackendRegistry } from '../mediaBackends/types.js';
import {
  WatchlistAccessLostError,
  WatchlistItemUnsupportedError,
  WatchlistReadOnlyError,
  WatchlistRelinkRequiredError,
  type WatchlistAdapter,
  type WatchlistEntry,
  type WatchlistImportRegistry,
  type WatchlistLogger,
  type WatchlistService,
  type WatchlistSourceRegistry,
} from './types.js';

const MAX_WATCHLIST_ITEMS = 60;
const ENRICH_CONCURRENCY = 5;
const MAX_UNSUPPORTED_PUSH_UP_KEYS = 2000;
const PUSH_UP_COOLDOWN_BASE_MS = 60_000;
const PUSH_UP_COOLDOWN_MAX_MS = 30 * 60 * 1000;

interface PushUpCooldownState {
  readonly untilMs: number;
  readonly delayMs: number;
}

export interface CreateWatchlistServiceOptions {
  readonly registry: WatchlistSourceRegistry;
  readonly imports: WatchlistImportRegistry;
  readonly local: WatchlistAdapter;
  readonly db: Database.Database;
  readonly mediaBackends: MediaBackendRegistry;
  readonly mediaAvailability: MediaAvailabilityService;
  readonly logger: WatchlistLogger;
  readonly readOnly?: boolean;
  readonly now?: () => Date;
}

function fallbackTitleFor(entry: WatchlistEntry): string {
  const trimmed = (entry.title ?? '').trim();
  if (trimmed.length > 0) {
    return trimmed;
  }
  return `${entry.mediaType === 'movie' ? 'Movie' : 'TV'} #${entry.tmdbId}`;
}

function toFallbackItem(entry: WatchlistEntry): SeerrMediaItem {
  return {
    id: entry.tmdbId,
    mediaType: entry.mediaType,
    title: fallbackTitleFor(entry),
    overview: '',
    releaseDate: null,
    posterUrl: null,
    voteAverage: null,
    status: 'unknown',
  };
}

export function createWatchlistService(options: CreateWatchlistServiceOptions): WatchlistService {
  const { registry, imports, local, db, mediaBackends, mediaAvailability, logger } = options;
  const readOnly = options.readOnly === true;
  const now = options.now ?? (() => new Date());
  const inFlight = new Map<number, Promise<WatchlistAdapter | null>>();
  const unsupportedPushUpKeys = new Set<string>();
  const pushUpCooldown = new Map<number, PushUpCooldownState>();

  function recordUnsupportedPushUpKey(key: string): void {
    if (
      unsupportedPushUpKeys.size >= MAX_UNSUPPORTED_PUSH_UP_KEYS &&
      !unsupportedPushUpKeys.has(key)
    ) {
      const oldest = unsupportedPushUpKeys.values().next();
      if (!oldest.done) {
        unsupportedPushUpKeys.delete(oldest.value);
      }
    }
    unsupportedPushUpKeys.add(key);
  }

  async function isAvailable(adapter: WatchlistAdapter, user: AuthUser): Promise<boolean> {
    if (adapter === local) {
      return true;
    }
    try {
      return await adapter.isAvailableFor(user);
    } catch (err) {
      logger.warn(
        {
          adapter: adapter.id,
          userId: user.id,
          err: err instanceof Error ? err.message : 'Unknown error',
        },
        'Watchlist adapter availability check failed',
      );
      return false;
    }
  }

  async function resolve(user: AuthUser): Promise<WatchlistAdapter> {
    for (const adapter of registry.list()) {
      if (await isAvailable(adapter, user)) {
        return adapter;
      }
    }
    return local;
  }

  async function runWithFallback<T>(
    user: AuthUser,
    op: (adapter: WatchlistAdapter) => Promise<T>,
  ): Promise<{ readonly adapter: WatchlistAdapter; readonly result: T }> {
    for (const adapter of registry.list()) {
      if (!(await isAvailable(adapter, user))) {
        continue;
      }
      try {
        const result = await op(adapter);
        return { adapter, result };
      } catch (err) {
        if (err instanceof WatchlistAccessLostError) {
          logger.warn(
            { adapter: adapter.id, userId: user.id, err: err.message },
            'Watchlist adapter lost access; falling back',
          );
          continue;
        }
        throw err;
      }
    }
    const result = await op(local);
    return { adapter: local, result };
  }

  async function enrichEntries(entries: readonly WatchlistEntry[]): Promise<SeerrMediaItem[]> {
    const activeBackend = mediaBackends.active();
    if (!activeBackend) {
      return entries.map(toFallbackItem);
    }

    const items: (SeerrMediaItem | undefined)[] = new Array<SeerrMediaItem | undefined>(
      entries.length,
    );
    let cursor = 0;
    const worker = async (): Promise<void> => {
      while (cursor < entries.length) {
        const index = cursor;
        cursor += 1;
        const entry = entries[index];
        if (!entry) {
          continue;
        }
        let detail: SeerrMediaDetail | null = null;
        try {
          detail = activeBackend.getMediaSummary
            ? await activeBackend.getMediaSummary(entry.mediaType, entry.tmdbId)
            : await activeBackend.getMediaDetail(entry.mediaType, entry.tmdbId);
        } catch (err) {
          logger.warn(
            {
              mediaType: entry.mediaType,
              tmdbId: entry.tmdbId,
              err: err instanceof Error ? err.message : 'Unknown error',
            },
            'Watchlist detail lookup failed',
          );
        }
        if (detail) {
          items[index] = {
            id: entry.tmdbId,
            mediaType: entry.mediaType,
            title: detail.title,
            overview: detail.overview,
            releaseDate: detail.releaseDate,
            posterUrl: detail.posterUrl,
            backdropUrl: detail.backdropUrl,
            voteAverage: detail.voteAverage,
            status: detail.status,
          };
        } else {
          items[index] = toFallbackItem(entry);
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(ENRICH_CONCURRENCY, entries.length) }, () => worker()),
    );
    return items.filter((item): item is SeerrMediaItem => item !== undefined);
  }

  async function runPrepare(user: AuthUser): Promise<WatchlistAdapter | null> {
    for (const source of imports.list()) {
      if (source.isAvailable?.() === false) {
        continue;
      }
      if (hasWatchlistImport(db, user.id, source.id)) {
        continue;
      }
      try {
        const entries = await source.listForImport(user);
        const importedAtMs = now().getTime();
        const importedAt = new Date(importedAtMs).toISOString();
        let importedCount = 0;
        for (const entry of entries) {
          if (
            (entry.mediaType !== 'movie' && entry.mediaType !== 'tv') ||
            !Number.isInteger(entry.tmdbId) ||
            entry.tmdbId <= 0
          ) {
            continue;
          }
          const addedAt =
            entry.addedAt !== null && entry.addedAt.length > 0
              ? entry.addedAt
              : new Date(importedAtMs - importedCount).toISOString();
          addWatchlistItem(db, user.id, {
            mediaType: entry.mediaType,
            tmdbId: entry.tmdbId,
            title: entry.title,
            addedAt,
          });
          importedCount += 1;
        }
        recordWatchlistImport(db, user.id, source.id, importedCount, importedAt);
      } catch (err) {
        logger.warn(
          {
            source: source.id,
            userId: user.id,
            err: err instanceof Error ? err.message : 'Unknown error',
          },
          'Watchlist import failed',
        );
      }
    }

    const adapter = await resolve(user);
    if (adapter !== local && adapter.synced) {
      const cooldown = pushUpCooldown.get(user.id);
      if (cooldown !== undefined && now().getTime() < cooldown.untilMs) {
        return null;
      }
      const localEntries = listWatchlistItems(db, user.id).reverse();
      let hadTransientFailure = false;
      let lostAdapter: WatchlistAdapter | null = null;
      for (const entry of localEntries) {
        const pushKey = `${user.id}:${entry.mediaType}:${entry.tmdbId}`;
        if (unsupportedPushUpKeys.has(pushKey)) {
          continue;
        }
        try {
          const trimmedTitle = entry.title?.trim();
          const mutation: WatchlistMutation = {
            mediaType: entry.mediaType,
            tmdbId: entry.tmdbId,
            ...(trimmedTitle && trimmedTitle.length > 0 ? { title: trimmedTitle } : {}),
          };
          await adapter.add(user, mutation);
          removeWatchlistItem(db, user.id, entry.mediaType, entry.tmdbId);
        } catch (err) {
          if (err instanceof WatchlistItemUnsupportedError) {
            recordUnsupportedPushUpKey(pushKey);
            logger.warn(
              {
                adapter: adapter.id,
                userId: user.id,
                mediaType: entry.mediaType,
                tmdbId: entry.tmdbId,
                err: err.message,
              },
              'Watchlist item is unsupported by synced adapter; keeping locally without retrying',
            );
            continue;
          }
          hadTransientFailure = true;
          const nextDelayMs =
            cooldown !== undefined
              ? Math.min(cooldown.delayMs * 2, PUSH_UP_COOLDOWN_MAX_MS)
              : PUSH_UP_COOLDOWN_BASE_MS;
          pushUpCooldown.set(user.id, {
            untilMs: now().getTime() + nextDelayMs,
            delayMs: nextDelayMs,
          });
          if (err instanceof WatchlistAccessLostError) {
            lostAdapter = adapter;
            logger.warn(
              { adapter: adapter.id, userId: user.id, err: err.message },
              'Watchlist adapter lost access during local push-up; stopping push-up',
            );
          } else {
            logger.warn(
              {
                adapter: adapter.id,
                userId: user.id,
                mediaType: entry.mediaType,
                tmdbId: entry.tmdbId,
                err: err instanceof Error ? err.message : 'Unknown error',
              },
              'Watchlist local item push-up failed; stopping push-up',
            );
          }
          break;
        }
      }
      if (!hadTransientFailure) {
        pushUpCooldown.delete(user.id);
      }
      return lostAdapter;
    }
    return null;
  }

  function prepare(user: AuthUser): Promise<WatchlistAdapter | null> {
    if (readOnly) {
      return Promise.resolve(null);
    }
    const existing = inFlight.get(user.id);
    if (existing) {
      return existing;
    }
    const task = runPrepare(user).finally(() => {
      if (inFlight.get(user.id) === task) {
        inFlight.delete(user.id);
      }
    });
    inFlight.set(user.id, task);
    return task;
  }

  async function list(user: AuthUser): Promise<WatchlistResponse> {
    await prepare(user);
    const { adapter, result: adapterEntries } = await runWithFallback(user, (a) => a.list(user));
    const rawEntries =
      adapter !== local && adapter.synced
        ? [...adapterEntries, ...listWatchlistItems(db, user.id)]
        : adapterEntries;

    const seen = new Set<string>();
    const deduped: WatchlistEntry[] = [];
    for (const entry of rawEntries) {
      if (
        (entry.mediaType !== 'movie' && entry.mediaType !== 'tv') ||
        !Number.isInteger(entry.tmdbId) ||
        entry.tmdbId <= 0
      ) {
        continue;
      }
      const key = `${entry.mediaType}:${entry.tmdbId}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      deduped.push(entry);
    }

    const totalResults = deduped.length;
    const capped = deduped.slice(0, MAX_WATCHLIST_ITEMS);
    const enriched = await enrichEntries(capped);
    const items = await mediaAvailability.overlayItems(enriched);

    let relink: WatchlistResponse['relink'] = null;
    if (adapter === local) {
      for (const candidate of registry.list()) {
        if (!candidate.needsRelinkFor) {
          continue;
        }
        try {
          if (await candidate.needsRelinkFor(user)) {
            relink = { label: candidate.label };
            break;
          }
        } catch (err) {
          logger.warn(
            {
              adapter: candidate.id,
              userId: user.id,
              err: err instanceof Error ? err.message : 'Unknown error',
            },
            'Watchlist adapter relink check failed',
          );
        }
      }
    }

    return {
      provider: {
        id: adapter.id,
        label: adapter.label,
        synced: adapter.synced,
      },
      items,
      totalResults,
      relink,
    };
  }

  async function add(user: AuthUser, input: WatchlistMutation): Promise<void> {
    if (readOnly) {
      throw new WatchlistReadOnlyError();
    }
    await prepare(user);
    const { adapter } = await runWithFallback(user, (a) => a.add(user, input));
    recordWatchlisted(user, adapter, input);
  }

  /** Records the add in the activity events, whichever adapter holds the item. Never fails the add. */
  function recordWatchlisted(
    user: AuthUser,
    adapter: WatchlistAdapter,
    input: WatchlistMutation,
  ): void {
    try {
      recordActivityEvent(db, {
        userId: user.id,
        kind: 'watchlisted',
        serviceSlug: adapter.id === local.id ? 'homelobby' : adapter.id,
        mediaType: input.mediaType,
        itemId: `${input.mediaType}:${input.tmdbId}`,
        title: fallbackTitleFor({
          mediaType: input.mediaType,
          tmdbId: input.tmdbId,
          title: input.title ?? null,
          addedAt: null,
        }),
        now: now(),
      });
    } catch (err) {
      logger.warn(
        { userId: user.id, err: err instanceof Error ? err.message : 'Unknown error' },
        'Watchlist activity event failed',
      );
    }
  }

  async function remove(
    user: AuthUser,
    input: { readonly mediaType: MediaRequestType; readonly tmdbId: number },
  ): Promise<void> {
    if (readOnly) {
      throw new WatchlistReadOnlyError();
    }
    const lostAdapter = await prepare(user);
    const pushKey = `${user.id}:${input.mediaType}:${input.tmdbId}`;
    if (lostAdapter !== null) {
      removeWatchlistItem(db, user.id, input.mediaType, input.tmdbId);
      unsupportedPushUpKeys.delete(pushKey);
      throw new WatchlistRelinkRequiredError(lostAdapter.label);
    }
    const adapter = await resolve(user);
    if (adapter === local) {
      await local.remove(user, input);
      return;
    }
    try {
      await adapter.remove(user, input);
    } catch (err) {
      if (err instanceof WatchlistAccessLostError) {
        logger.warn(
          { adapter: adapter.id, userId: user.id, err: err.message },
          'Watchlist adapter lost access during remove',
        );
        removeWatchlistItem(db, user.id, input.mediaType, input.tmdbId);
        unsupportedPushUpKeys.delete(pushKey);
        throw new WatchlistRelinkRequiredError(adapter.label);
      }
      throw err;
    }
    if (adapter.synced) {
      removeWatchlistItem(db, user.id, input.mediaType, input.tmdbId);
      unsupportedPushUpKeys.delete(pushKey);
    }
  }

  return {
    resolve,
    list,
    add,
    remove,
  };
}
