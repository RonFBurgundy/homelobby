import type Database from 'better-sqlite3';
import { z } from 'zod';
import type { AuthUser, MediaRequestType, WatchlistMutation } from '@homelobby/shared';
import type { CoreLogger } from '../integrations/types.js';
import type { PlexUserTokenStore } from '../services/plexUserTokens/index.js';
import {
  WatchlistAccessLostError,
  WatchlistItemUnsupportedError,
  type WatchlistAdapter,
  type WatchlistEntry,
} from '../services/watchlist/index.js';

const DISCOVER_ORIGIN = 'https://discover.provider.plex.tv';
const METADATA_ORIGIN = 'https://metadata.provider.plex.tv';
const PLEX_PRODUCT = 'Home Lobby';
const PLEX_TIMEOUT_MS = 10_000;
const PAGE_SIZE = 100;
const TARGET_LIST_ITEMS = 60;
const MAX_LIST_ITEMS = 300;
const RATING_KEY_CACHE_MAX = 2000;
const NEGATIVE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const TMDB_GUID_RE = /^tmdb:\/\/([1-9]\d*)$/;

const WatchlistGuidSchema = z.object({
  id: z.string(),
});

const WatchlistItemSchema = z.object({
  ratingKey: z.string().min(1),
  type: z.string().min(1),
  title: z.string(),
  addedAt: z.number().finite().optional(),
  Guid: z.array(WatchlistGuidSchema).optional(),
});

const WatchlistContainerSchema = z.object({
  MediaContainer: z.object({
    totalSize: z.number().int().nonnegative().optional(),
    size: z.number().int().nonnegative().optional(),
    Metadata: z.array(z.unknown()).optional(),
  }),
});

const MatchesItemSchema = z.object({
  ratingKey: z.string().min(1),
});

const MatchesContainerSchema = z.object({
  MediaContainer: z.object({
    Metadata: z.array(z.unknown()).optional(),
  }),
});

export interface CreatePlexWatchlistAdapterOptions {
  readonly db: Database.Database;
  readonly tokens: PlexUserTokenStore;
  readonly isConfigured: () => boolean;
  readonly clientIdentifier: string;
  readonly logger: CoreLogger;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly readOnly?: boolean | undefined;
}

function cacheKeyOf(mediaType: MediaRequestType, tmdbId: number): string {
  return `${mediaType}:${tmdbId}`;
}

function mapPlexType(plexType: string): MediaRequestType | null {
  if (plexType === 'movie') return 'movie';
  if (plexType === 'show') return 'tv';
  return null;
}

function toPlexMatchType(mediaType: MediaRequestType): '1' | '2' {
  return mediaType === 'movie' ? '1' : '2';
}

function extractTmdbId(guids: readonly { readonly id: string }[] | undefined): number | null {
  if (!guids) return null;
  for (const guid of guids) {
    const match = TMDB_GUID_RE.exec(guid.id);
    if (!match?.[1]) continue;
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isSafeInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return null;
}

function epochSecondsToIso(epochSeconds: number | undefined): string | null {
  if (epochSeconds === undefined) return null;
  const date = new Date(epochSeconds * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

async function drainBody(response: Response): Promise<void> {
  if (!response.body) return;
  try {
    await response.body.cancel();
  } catch {
    // Response body may already be closed or disturbed; safe to ignore while discarding it.
  }
}

export function createPlexWatchlistAdapter(
  opts: CreatePlexWatchlistAdapterOptions,
): WatchlistAdapter {
  const { db, tokens, isConfigured, clientIdentifier, logger } = opts;
  const fetchImpl: typeof fetch = opts.fetchImpl ?? fetch;
  const readOnly = opts.readOnly ?? false;
  const ratingKeyCache = new Map<string, string>();
  const missingRatingKeyCache = new Map<string, number>();

  function setCachedRatingKey(mediaType: MediaRequestType, tmdbId: number, ratingKey: string): void {
    const key = cacheKeyOf(mediaType, tmdbId);
    missingRatingKeyCache.delete(key);
    if (ratingKeyCache.has(key)) {
      ratingKeyCache.delete(key);
    } else if (ratingKeyCache.size >= RATING_KEY_CACHE_MAX) {
      const oldestKey = ratingKeyCache.keys().next().value;
      if (oldestKey !== undefined) {
        ratingKeyCache.delete(oldestKey);
      }
    }
    ratingKeyCache.set(key, ratingKey);
  }

  function setCachedMissingRatingKey(mediaType: MediaRequestType, tmdbId: number): void {
    const key = cacheKeyOf(mediaType, tmdbId);
    if (missingRatingKeyCache.has(key)) {
      missingRatingKeyCache.delete(key);
    } else if (missingRatingKeyCache.size >= RATING_KEY_CACHE_MAX) {
      const oldestKey = missingRatingKeyCache.keys().next().value;
      if (oldestKey !== undefined) {
        missingRatingKeyCache.delete(oldestKey);
      }
    }
    missingRatingKeyCache.set(key, Date.now() + NEGATIVE_CACHE_TTL_MS);
  }

  function isCachedMissingRatingKey(mediaType: MediaRequestType, tmdbId: number): boolean {
    const key = cacheKeyOf(mediaType, tmdbId);
    const expiresAt = missingRatingKeyCache.get(key);
    if (expiresAt === undefined) {
      return false;
    }
    if (Date.now() >= expiresAt) {
      missingRatingKeyCache.delete(key);
      return false;
    }
    return true;
  }

  function buildHeaders(token: string): Record<string, string> {
    return {
      'X-Plex-Token': token,
      Accept: 'application/json',
      'X-Plex-Product': PLEX_PRODUCT,
      'X-Plex-Client-Identifier': clientIdentifier,
    };
  }

  function requireToken(user: AuthUser): string {
    const token = tokens.get(db, user);
    if (token === null) {
      throw new WatchlistAccessLostError('plex', 'Plex access was revoked');
    }
    return token;
  }

  async function requestPlex(
    user: AuthUser,
    token: string,
    url: string,
    method: 'GET' | 'PUT',
    options?: { readonly allowNotFound?: boolean },
  ): Promise<Response> {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method,
        headers: buildHeaders(token),
        redirect: 'manual',
        signal: AbortSignal.timeout(PLEX_TIMEOUT_MS),
      });
    } catch (err) {
      const errMessage = err instanceof Error ? err.message : 'Unknown error';
      logger.warn(
        { userId: user.id, adapter: 'plex', err: errMessage },
        'Plex watchlist request failed',
      );
      if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw new Error('Plex watchlist request timed out', { cause: err });
      }
      throw new Error('Plex watchlist request failed', { cause: err });
    }

    if (response.status === 401) {
      await drainBody(response);
      if (!readOnly) {
        tokens.remove(db, user.id);
        logger.warn(
          { userId: user.id, adapter: 'plex', status: 401 },
          'Plex watchlist returned 401; removed stored Plex user token',
        );
      } else {
        logger.warn(
          { userId: user.id, adapter: 'plex', status: 401 },
          'Plex watchlist returned 401 in read-only mode; kept stored Plex user token',
        );
      }
      throw new WatchlistAccessLostError('plex', 'Plex access was revoked');
    }

    if (options?.allowNotFound && response.status === 404) {
      await drainBody(response);
      return response;
    }

    if (!response.ok) {
      await drainBody(response);
      throw new Error(`Plex watchlist request failed with status ${response.status}`);
    }

    return response;
  }

  async function parseJson(response: Response): Promise<unknown> {
    try {
      return await response.json();
    } catch {
      throw new Error('Plex watchlist returned invalid JSON');
    }
  }

  async function resolveRatingKey(
    user: AuthUser,
    token: string,
    mediaType: MediaRequestType,
    tmdbId: number,
  ): Promise<string | null> {
    const cacheKey = cacheKeyOf(mediaType, tmdbId);
    const cached = ratingKeyCache.get(cacheKey);
    if (cached !== undefined) {
      ratingKeyCache.delete(cacheKey);
      ratingKeyCache.set(cacheKey, cached);
      return cached;
    }

    if (isCachedMissingRatingKey(mediaType, tmdbId)) {
      return null;
    }

    if (!Number.isSafeInteger(tmdbId) || tmdbId <= 0) {
      return null;
    }

    const plexType = toPlexMatchType(mediaType);
    const url = `${METADATA_ORIGIN}/library/metadata/matches?type=${plexType}&guid=tmdb://${tmdbId}`;
    const response = await requestPlex(user, token, url, 'GET');
    const body = await parseJson(response);
    const parsedContainer = MatchesContainerSchema.safeParse(body);
    if (!parsedContainer.success) {
      throw new Error('Plex metadata match returned an unexpected payload');
    }

    const first = parsedContainer.data.MediaContainer.Metadata?.[0];
    if (first === undefined) {
      setCachedMissingRatingKey(mediaType, tmdbId);
      return null;
    }
    const parsedItem = MatchesItemSchema.safeParse(first);
    if (!parsedItem.success) {
      setCachedMissingRatingKey(mediaType, tmdbId);
      return null;
    }

    setCachedRatingKey(mediaType, tmdbId, parsedItem.data.ratingKey);
    return parsedItem.data.ratingKey;
  }

  return {
    id: 'plex',
    label: 'Plex',
    synced: true,

    async isAvailableFor(user: AuthUser): Promise<boolean> {
      return isConfigured() && tokens.has(db, user);
    },

    async needsRelinkFor(user: AuthUser): Promise<boolean> {
      return isConfigured() && user.plexUserId !== null && !tokens.has(db, user);
    },

    async list(user: AuthUser): Promise<readonly WatchlistEntry[]> {
      const token = requireToken(user);
      const entries: WatchlistEntry[] = [];
      let offset = 0;
      let malformedCount = 0;

      while (offset < MAX_LIST_ITEMS) {
        const url = `${DISCOVER_ORIGIN}/library/sections/watchlist/all?includeGuids=1&X-Plex-Container-Start=${offset}&X-Plex-Container-Size=${PAGE_SIZE}`;
        const response = await requestPlex(user, token, url, 'GET');
        const body = await parseJson(response);
        const parsedContainer = WatchlistContainerSchema.safeParse(body);
        if (!parsedContainer.success) {
          throw new Error('Plex watchlist returned an unexpected payload');
        }

        const container = parsedContainer.data.MediaContainer;
        const metadata = container.Metadata ?? [];

        for (const rawItem of metadata) {
          const parsedItem = WatchlistItemSchema.safeParse(rawItem);
          if (!parsedItem.success) {
            malformedCount += 1;
            continue;
          }
          const item = parsedItem.data;
          const mediaType = mapPlexType(item.type);
          if (mediaType === null) {
            continue;
          }
          const tmdbId = extractTmdbId(item.Guid);
          if (tmdbId === null) {
            continue;
          }
          setCachedRatingKey(mediaType, tmdbId, item.ratingKey);
          entries.push({
            mediaType,
            tmdbId,
            title: item.title.trim().length > 0 ? item.title : null,
            addedAt: epochSecondsToIso(item.addedAt),
          });
        }

        if (metadata.length === 0) {
          break;
        }
        if (entries.length >= TARGET_LIST_ITEMS) {
          break;
        }
        offset += metadata.length;
        if (container.totalSize !== undefined && offset >= container.totalSize) {
          break;
        }
        if (metadata.length < PAGE_SIZE) {
          break;
        }
      }

      if (malformedCount > 0) {
        logger.warn(
          { adapter: 'plex', malformedCount },
          'Skipped malformed items from Plex watchlist response',
        );
      }

      return entries;
    },

    async add(user: AuthUser, input: WatchlistMutation): Promise<void> {
      if (readOnly) {
        throw new Error('Plex watchlist is read-only');
      }
      const token = requireToken(user);
      const cacheKey = cacheKeyOf(input.mediaType, input.tmdbId);
      const wasCached = ratingKeyCache.has(cacheKey);
      const ratingKey = await resolveRatingKey(user, token, input.mediaType, input.tmdbId);
      if (ratingKey === null) {
        throw new WatchlistItemUnsupportedError('plex', 'Plex', 'This title is not on Plex');
      }
      const addUrl = (rk: string) =>
        `${DISCOVER_ORIGIN}/actions/addToWatchlist?ratingKey=${encodeURIComponent(rk)}`;
      const response = await requestPlex(user, token, addUrl(ratingKey), 'PUT', {
        allowNotFound: true,
      });
      await drainBody(response);
      if (response.status !== 404) {
        return;
      }

      ratingKeyCache.delete(cacheKey);
      if (!wasCached) {
        throw new Error('Plex watchlist request failed with status 404');
      }

      const freshRatingKey = await resolveRatingKey(user, token, input.mediaType, input.tmdbId);
      if (freshRatingKey === null) {
        throw new WatchlistItemUnsupportedError('plex', 'Plex', 'This title is not on Plex');
      }
      const retryResponse = await requestPlex(user, token, addUrl(freshRatingKey), 'PUT', {
        allowNotFound: true,
      });
      await drainBody(retryResponse);
      if (retryResponse.status === 404) {
        ratingKeyCache.delete(cacheKey);
        throw new Error('Plex watchlist request failed with status 404');
      }
    },

    async remove(
      user: AuthUser,
      input: { readonly mediaType: MediaRequestType; readonly tmdbId: number },
    ): Promise<void> {
      if (readOnly) {
        throw new Error('Plex watchlist is read-only');
      }
      const token = requireToken(user);
      const ratingKey = await resolveRatingKey(user, token, input.mediaType, input.tmdbId);
      if (ratingKey === null) {
        return;
      }
      const url = `${DISCOVER_ORIGIN}/actions/removeFromWatchlist?ratingKey=${encodeURIComponent(ratingKey)}`;
      const response = await requestPlex(user, token, url, 'PUT', { allowNotFound: true });
      await drainBody(response);
    },
  };
}
