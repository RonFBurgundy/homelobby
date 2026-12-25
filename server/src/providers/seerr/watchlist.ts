import type {
  AuthUser,
  MediaRequestType,
  SeerrMediaDetail,
  SeerrMediaItem,
  SeerrWatchlistResponse,
} from '@homelobby/shared';
import type { SeerrTransport } from './transport.js';
import type { RawSeerrWatchlistItem, RawSeerrWatchlistPage } from './types.js';

export interface SeerrWatchlistDeps {
  resolveSeerrUserId(user: AuthUser): Promise<number | undefined>;
  fetchMediaDetail(
    mediaType: MediaRequestType,
    mediaId: number,
    includeExtras: boolean,
  ): Promise<SeerrMediaDetail | null>;
}

export function createSeerrWatchlist(ctx: SeerrTransport, deps: SeerrWatchlistDeps) {
  async function listWatchlist(user: AuthUser): Promise<SeerrWatchlistResponse> {
    if (!ctx.isConfigured) {
      return { configured: false, items: [], totalResults: 0 };
    }

    const seerrUserId = await deps.resolveSeerrUserId(user);
    if (seerrUserId === undefined) {
      return { configured: true, items: [], totalResults: 0 };
    }

    const firstPage = await ctx.requestJson<RawSeerrWatchlistPage>('/api/v1/discover/watchlist', {
      searchParams: { page: '1' },
      asUserId: seerrUserId,
    });
    const rawEntries: RawSeerrWatchlistItem[] = Array.isArray(firstPage.results)
      ? [...firstPage.results]
      : [];
    if (typeof firstPage.totalPages === 'number' && firstPage.totalPages >= 2) {
      const secondPage = await ctx.requestJson<RawSeerrWatchlistPage>(
        '/api/v1/discover/watchlist',
        {
          searchParams: { page: '2' },
          asUserId: seerrUserId,
        },
      );
      if (Array.isArray(secondPage.results)) {
        rawEntries.push(...secondPage.results);
      }
    }

    const maxItems = 30;
    const seen = new Set<string>();
    const entries: { mediaType: MediaRequestType; tmdbId: number; title: string }[] = [];
    for (const entry of rawEntries) {
      if (entries.length >= maxItems) {
        break;
      }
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
          detail = await deps.fetchMediaDetail(entry.mediaType, entry.tmdbId, false);
        } catch (err) {
          ctx.logWarn(
            {
              mediaType: entry.mediaType,
              tmdbId: entry.tmdbId,
              err: err instanceof Error ? err.message : 'Unknown error',
            },
            'Seerr watchlist detail lookup failed',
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
          items[index] = {
            id: entry.tmdbId,
            mediaType: entry.mediaType,
            title: entry.title,
            overview: '',
            releaseDate: null,
            posterUrl: null,
            voteAverage: null,
            status: 'unknown',
          };
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(5, entries.length) }, () => worker()));

    return {
      configured: true,
      items: items.filter((item): item is SeerrMediaItem => item !== undefined),
      totalResults:
        typeof firstPage.totalResults === 'number' && firstPage.totalResults >= 0
          ? Math.floor(firstPage.totalResults)
          : entries.length,
    };
  }

  return {
    listWatchlist,
  };
}
