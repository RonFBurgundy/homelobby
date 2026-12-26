import type { AuthUser, MediaRequestType } from '@homelobby/shared';
import type { SeerrTransport } from './transport.js';
import type { RawSeerrWatchlistItem, RawSeerrWatchlistPage } from './types.js';

export interface SeerrWatchlistDeps {
  resolveSeerrUserIdStrict(
    user: AuthUser,
    opts?: { readonly autoImport?: boolean },
  ): Promise<number | undefined>;
}

export interface SeerrWatchlistRawEntry {
  readonly mediaType: MediaRequestType;
  readonly tmdbId: number;
  readonly title: string;
}

const IMPORT_MAX_PAGES = 5;

export function createSeerrWatchlist(ctx: SeerrTransport, deps: SeerrWatchlistDeps) {
  async function listWatchlistEntries(user: AuthUser): Promise<SeerrWatchlistRawEntry[]> {
    if (!ctx.isConfigured) {
      return [];
    }

    const seerrUserId = await deps.resolveSeerrUserIdStrict(user, { autoImport: true });
    if (seerrUserId === undefined) {
      return [];
    }

    const firstPage = await ctx.requestJson<RawSeerrWatchlistPage>('/api/v1/discover/watchlist', {
      searchParams: { page: '1' },
      asUserId: seerrUserId,
    });
    const rawEntries: RawSeerrWatchlistItem[] = Array.isArray(firstPage.results)
      ? [...firstPage.results]
      : [];
    const totalPages =
      typeof firstPage.totalPages === 'number' && firstPage.totalPages >= 1
        ? Math.floor(firstPage.totalPages)
        : 1;
    const lastPage = Math.min(IMPORT_MAX_PAGES, totalPages);
    for (let page = 2; page <= lastPage; page += 1) {
      const nextPage = await ctx.requestJson<RawSeerrWatchlistPage>('/api/v1/discover/watchlist', {
        searchParams: { page: String(page) },
        asUserId: seerrUserId,
      });
      if (Array.isArray(nextPage.results)) {
        rawEntries.push(...nextPage.results);
      }
    }

    const seen = new Set<string>();
    const entries: SeerrWatchlistRawEntry[] = [];
    for (const entry of rawEntries) {
      const mediaType = entry.mediaType;
      const tmdbId = entry.tmdbId;
      if (
        (mediaType !== 'movie' && mediaType !== 'tv') ||
        typeof tmdbId !== 'number' ||
        !Number.isInteger(tmdbId) ||
        tmdbId <= 0
      ) {
        continue;
      }
      const key = `${mediaType}:${tmdbId}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      const rawTitle = (entry.title ?? '').trim();
      entries.push({
        mediaType,
        tmdbId,
        title:
          rawTitle.length > 0 ? rawTitle : `${mediaType === 'movie' ? 'Movie' : 'TV'} #${tmdbId}`,
      });
    }

    return entries;
  }

  return {
    listWatchlistEntries,
  };
}
