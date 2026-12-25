import type {
  AuthUser,
  MusicDiscoveryItem,
  MusicUnifiedSearchResponse,
} from '@homelobby/shared';
import {
  normalizeDiscoveryItem,
  type RawTrackseerrListResponse,
} from './normalize/discovery.js';
import type { TrackseerrContext } from './transport.js';

function extractItems(
  result: PromiseSettledResult<RawTrackseerrListResponse>,
): MusicDiscoveryItem[] {
  if (result.status !== 'fulfilled') {
    return [];
  }
  const rawItems = Array.isArray(result.value.items) ? result.value.items : [];
  const items: MusicDiscoveryItem[] = [];
  for (const raw of rawItems) {
    const normalized = normalizeDiscoveryItem(raw);
    if (normalized) {
      items.push(normalized);
    }
  }
  return items;
}

export function createTrackseerrSearch(ctx: TrackseerrContext) {
  async function searchUnified(
    user: AuthUser,
    query: string,
  ): Promise<MusicUnifiedSearchResponse> {
    const trimmedQuery = query.trim();
    if (!ctx.isConfigured || ctx.isUnlinked(user) || trimmedQuery.length === 0) {
      return {
        configured: ctx.isConfigured,
        query: trimmedQuery,
        artists: [],
        albums: [],
        tracks: [],
      };
    }

    const [artistsRes, albumsRes, tracksRes] = await Promise.allSettled([
      ctx.requestJson<RawTrackseerrListResponse>(user, '/api/discovery/search', {
        searchParams: { q: trimmedQuery, type: 'artist' },
      }),
      ctx.requestJson<RawTrackseerrListResponse>(user, '/api/discovery/search', {
        searchParams: { q: trimmedQuery, type: 'album' },
      }),
      ctx.requestJson<RawTrackseerrListResponse>(user, '/api/discovery/search', {
        searchParams: { q: trimmedQuery, type: 'track' },
      }),
    ]);

    return {
      configured: true,
      query: trimmedQuery,
      artists: extractItems(artistsRes),
      albums: extractItems(albumsRes),
      tracks: extractItems(tracksRes),
    };
  }

  return {
    searchUnified,
  };
}
