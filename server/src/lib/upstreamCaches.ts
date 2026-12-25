import type {
  BookCollectionsResponse,
  BooksListResponse,
  RecentRequestsResponse,
  SeerrHomeResponse,
} from '@homelobby/shared';
import { createSwrCache, type SwrCache, type SwrCacheLogger } from './swrCache.js';

export const UPSTREAM_CACHE_FRESH_MS = 60_000;
export const UPSTREAM_CACHE_STALE_MS = 10 * 60_000;

export const BOOKS_LIST_CACHE_MAX_ENTRIES = 64;
export const BOOKS_COLLECTIONS_CACHE_MAX_ENTRIES = 16;
export const MEDIA_HOME_CACHE_MAX_ENTRIES = 16;
export const RECENT_REQUESTS_CACHE_MAX_ENTRIES = 256;

export interface CreateUpstreamCachesOptions {
  readonly logger?: SwrCacheLogger;
  readonly now?: () => number;
}

export interface UpstreamCaches {
  readonly booksList: SwrCache<BooksListResponse>;
  readonly booksCollections: SwrCache<BookCollectionsResponse>;
  readonly mediaHome: SwrCache<SeerrHomeResponse>;
  readonly recentRequests: SwrCache<RecentRequestsResponse>;
  invalidateBooks(): void;
  invalidateMediaHome(): void;
  invalidateRecentRequests(): void;
}

export function createUpstreamCaches(options: CreateUpstreamCachesOptions = {}): UpstreamCaches {
  const { logger, now } = options;
  const booksList = createSwrCache<BooksListResponse>({
    name: 'books-list',
    freshMs: UPSTREAM_CACHE_FRESH_MS,
    staleMs: UPSTREAM_CACHE_STALE_MS,
    maxEntries: BOOKS_LIST_CACHE_MAX_ENTRIES,
    logger,
    now,
  });
  const booksCollections = createSwrCache<BookCollectionsResponse>({
    name: 'books-collections',
    freshMs: UPSTREAM_CACHE_FRESH_MS,
    staleMs: UPSTREAM_CACHE_STALE_MS,
    maxEntries: BOOKS_COLLECTIONS_CACHE_MAX_ENTRIES,
    logger,
    now,
  });
  const mediaHome = createSwrCache<SeerrHomeResponse>({
    name: 'media-home',
    freshMs: UPSTREAM_CACHE_FRESH_MS,
    staleMs: UPSTREAM_CACHE_STALE_MS,
    maxEntries: MEDIA_HOME_CACHE_MAX_ENTRIES,
    logger,
    now,
  });
  const recentRequests = createSwrCache<RecentRequestsResponse>({
    name: 'recent-requests',
    freshMs: UPSTREAM_CACHE_FRESH_MS,
    staleMs: UPSTREAM_CACHE_STALE_MS,
    maxEntries: RECENT_REQUESTS_CACHE_MAX_ENTRIES,
    logger,
    now,
  });

  return {
    booksList,
    booksCollections,
    mediaHome,
    recentRequests,
    invalidateBooks() {
      booksList.invalidate();
      booksCollections.invalidate();
    },
    invalidateMediaHome() {
      mediaHome.invalidate();
    },
    invalidateRecentRequests() {
      recentRequests.invalidate();
    },
  };
}
