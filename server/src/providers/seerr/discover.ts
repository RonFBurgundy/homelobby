import type {
  MediaFeed,
  MediaRequestType,
  SeerrDiscoverResponse,
  SeerrDiscoverRow,
  SeerrGenre,
  SeerrGenresResponse,
  SeerrHomeResponse,
  SeerrMediaDetail,
  SeerrMediaItem,
  SeerrNetwork,
  SeerrNetworkMediaResponse,
  SeerrStudio,
  SeerrStudioMediaResponse,
} from '@homelobby/shared';
import {
  DISCOVER_NETWORKS,
  DISCOVER_STUDIOS,
  TMDB_NETWORK_LOGO_BASE,
  TMDB_STUDIO_LOGO_BASE,
  isDiscoverNetworkId,
  isDiscoverStudioId,
  normalizeMediaItems,
  resolveTmdbImageUrl,
} from './normalize/common.js';
import type { SeerrTransport } from './transport.js';
import {
  SeerrNetworkNotAllowedError,
  SeerrStudioNotAllowedError,
  type EntityListCache,
  type RawSeerrDiscoverPayload,
  type RawSeerrGenre,
  type RawSeerrNetworkPayload,
  type RawSeerrWatchlistItem,
  type SeerrDiscoverParams,
} from './types.js';

const NETWORKS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const NETWORKS_FAILURE_TTL_MS = 5 * 60 * 1000;

interface EntityKind {
  readonly label: 'network' | 'studio';
  readonly defs: ReadonlyArray<{ readonly id: number; readonly title: string }>;
  readonly metaPath: string;
  readonly discoverPath: string;
  readonly logoBase: string;
  readonly mediaType: MediaRequestType;
}

const NETWORK_KIND: EntityKind = {
  label: 'network',
  defs: DISCOVER_NETWORKS,
  metaPath: '/api/v1/network',
  discoverPath: '/api/v1/discover/tv/network',
  logoBase: TMDB_NETWORK_LOGO_BASE,
  mediaType: 'tv',
};

const STUDIO_KIND: EntityKind = {
  label: 'studio',
  defs: DISCOVER_STUDIOS,
  metaPath: '/api/v1/studio',
  discoverPath: '/api/v1/discover/movies/studio',
  logoBase: TMDB_STUDIO_LOGO_BASE,
  mediaType: 'movie',
};

export interface SeerrDiscoverDeps {
  fetchMediaDetail(
    mediaType: MediaRequestType,
    mediaId: number,
    includeExtras: boolean,
  ): Promise<SeerrMediaDetail | null>;
}

export function createSeerrDiscover(ctx: SeerrTransport, deps: SeerrDiscoverDeps) {
  let networksCache: EntityListCache | null = null;
  let studiosCache: EntityListCache | null = null;

  async function discover(params: SeerrDiscoverParams): Promise<SeerrDiscoverResponse> {
    const query = (params.query ?? '').trim();
    const page = params.page && params.page > 0 ? params.page : 1;

    if (!ctx.isConfigured) {
      return {
        configured: false,
        feed: params.feed,
        query,
        page: 1,
        totalPages: 0,
        results: [],
      };
    }

    let pathname: string;
    const searchParams: Record<string, string> = { page: String(page) };
    let fallbackType: MediaRequestType | null = null;

    if (query.length > 0) {
      pathname = '/api/v1/search';
      searchParams['query'] = query;
    } else if (params.feed === 'movies') {
      pathname = '/api/v1/discover/movies';
      fallbackType = 'movie';
    } else if (params.feed === 'upcoming_movies') {
      pathname = '/api/v1/discover/movies/upcoming';
      fallbackType = 'movie';
    } else if (params.feed === 'tv') {
      pathname = '/api/v1/discover/tv';
      fallbackType = 'tv';
    } else if (params.feed === 'upcoming_tv') {
      pathname = '/api/v1/discover/tv/upcoming';
      fallbackType = 'tv';
    } else {
      pathname = '/api/v1/discover/trending';
    }

    const payload = await ctx.requestJson<RawSeerrDiscoverPayload>(pathname, { searchParams });
    const rawResults = Array.isArray(payload.results) ? payload.results : [];
    const results = normalizeMediaItems(rawResults, fallbackType);

    return {
      configured: true,
      feed: params.feed,
      query,
      page: typeof payload.page === 'number' && payload.page > 0 ? payload.page : page,
      totalPages:
        typeof payload.totalPages === 'number' && payload.totalPages >= 0 ? payload.totalPages : 1,
      results,
    };
  }

  async function loadRecentlyAdded(): Promise<SeerrMediaItem[]> {
    const payload = await ctx.requestJson<{ results?: RawSeerrWatchlistItem[] }>('/api/v1/media', {
      searchParams: { filter: 'allavailable', take: '20', sort: 'mediaAdded' },
    });
    const raw = Array.isArray(payload.results) ? payload.results : [];
    const entries: { mediaType: MediaRequestType; tmdbId: number }[] = [];
    const seen = new Set<string>();
    for (const entry of raw) {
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
      entries.push({ mediaType, tmdbId });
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
        try {
          const detail = await deps.fetchMediaDetail(entry.mediaType, entry.tmdbId, false);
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
          }
        } catch (err) {
          ctx.logWarn(
            {
              mediaType: entry.mediaType,
              tmdbId: entry.tmdbId,
              err: err instanceof Error ? err.message : 'Unknown error',
            },
            'Seerr recently added detail lookup failed',
          );
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(5, entries.length) }, () => worker()));
    return items.filter((item): item is SeerrMediaItem => item !== undefined);
  }

  async function discoverHome(): Promise<SeerrHomeResponse> {
    if (!ctx.isConfigured) {
      return { configured: false, rows: [] };
    }

    const rowDefs: ReadonlyArray<{
      readonly key: string;
      readonly title: string;
      readonly feed: MediaFeed;
    }> = [
      { key: 'trending', title: 'Trending', feed: 'trending' },
      { key: 'movies', title: 'Popular Movies', feed: 'movies' },
      { key: 'upcoming_movies', title: 'Upcoming Movies', feed: 'upcoming_movies' },
      { key: 'tv', title: 'Popular TV', feed: 'tv' },
      { key: 'upcoming_tv', title: 'Upcoming TV', feed: 'upcoming_tv' },
    ];

    const settled = await Promise.allSettled(
      rowDefs.map((def) => discover({ feed: def.feed, page: 1 })),
    );

    const rows: SeerrDiscoverRow[] = [];
    for (let i = 0; i < rowDefs.length; i++) {
      const def = rowDefs[i];
      const result = settled[i];
      if (!def || !result || result.status !== 'fulfilled') {
        continue;
      }
      if (result.value.results.length > 0) {
        rows.push({
          key: def.key,
          title: def.title,
          feed: def.feed,
          items: result.value.results,
        });
      }
    }

    const extraDefs: ReadonlyArray<{
      readonly key: string;
      readonly title: string;
      readonly load: () => Promise<SeerrMediaItem[]>;
    }> = [{ key: 'recently_added', title: 'Recently Added', load: loadRecentlyAdded }];
    const extraSettled = await Promise.allSettled(extraDefs.map((def) => def.load()));
    for (let i = 0; i < extraDefs.length; i++) {
      const def = extraDefs[i];
      const result = extraSettled[i];
      if (!def || !result) {
        continue;
      }
      if (result.status === 'rejected') {
        const reason: unknown = result.reason;
        ctx.logWarn(
          { row: def.key, err: reason instanceof Error ? reason.message : 'Unknown error' },
          'Seerr extra discover row failed',
        );
        continue;
      }
      if (result.value.length > 0) {
        rows.push({ key: def.key, title: def.title, feed: 'trending', items: result.value });
      }
    }

    return { configured: true, rows };
  }

  async function loadEntityList(
    kind: EntityKind,
    cache: EntityListCache | null,
  ): Promise<EntityListCache> {
    const now = Date.now();
    if (cache && now - cache.atMs < cache.ttlMs) {
      return cache;
    }
    const settled = await Promise.allSettled(
      kind.defs.map((d) => ctx.requestJson<RawSeerrNetworkPayload>(`${kind.metaPath}/${d.id}`)),
    );
    let anyFailed = false;
    const entities: SeerrNetwork[] = [];
    for (let i = 0; i < kind.defs.length; i++) {
      const def = kind.defs[i];
      const result = settled[i];
      if (!def || !result) {
        continue;
      }
      if (result.status === 'rejected') {
        anyFailed = true;
        const reason: unknown = result.reason;
        ctx.logWarn(
          { [kind.label]: def.id, err: reason instanceof Error ? reason.message : 'Unknown error' },
          `Seerr ${kind.label} lookup failed`,
        );
        entities.push({ id: def.id, name: def.title, logoUrl: null });
        continue;
      }
      const name = typeof result.value.name === 'string' ? result.value.name.trim() : '';
      entities.push({
        id: def.id,
        name: name.length > 0 ? name : def.title,
        logoUrl: resolveTmdbImageUrl(result.value.logoPath, kind.logoBase),
      });
    }
    return {
      atMs: now,
      ttlMs: anyFailed ? NETWORKS_FAILURE_TTL_MS : NETWORKS_CACHE_TTL_MS,
      value: entities,
    };
  }

  async function loadNetworks(): Promise<ReadonlyArray<SeerrNetwork>> {
    networksCache = await loadEntityList(NETWORK_KIND, networksCache);
    return networksCache.value;
  }

  async function loadStudios(): Promise<ReadonlyArray<SeerrStudio>> {
    studiosCache = await loadEntityList(STUDIO_KIND, studiosCache);
    return studiosCache.value;
  }

  async function discoverEntity(
    kind: EntityKind,
    id: number,
    page: number,
    loadKnown: () => Promise<ReadonlyArray<SeerrNetwork>>,
  ): Promise<{
    readonly entity: SeerrNetwork;
    readonly page: number;
    readonly totalPages: number;
    readonly results: SeerrMediaItem[];
  }> {
    const safePage = Number.isInteger(page) && page > 0 ? page : 1;
    const payload = await ctx.requestJson<RawSeerrDiscoverPayload>(`${kind.discoverPath}/${id}`, {
      searchParams: { page: String(safePage) },
    });
    const known = (await loadKnown()).find((e) => e.id === id);
    const fallbackName =
      kind.defs.find((d) => d.id === id)?.title ??
      `${kind.label === 'studio' ? 'Studio' : 'Network'} ${id}`;
    let entity: SeerrNetwork = known ?? { id, name: fallbackName, logoUrl: null };
    const raw = kind.label === 'studio' ? payload.studio : payload.network;
    if (raw) {
      const name = typeof raw.name === 'string' ? raw.name.trim() : '';
      const logoUrl = resolveTmdbImageUrl(raw.logoPath, kind.logoBase);
      entity = {
        id,
        name: name.length > 0 ? name : entity.name,
        logoUrl: logoUrl ?? entity.logoUrl,
      };
    }
    const rawResults = Array.isArray(payload.results) ? payload.results : [];
    return {
      entity,
      page: typeof payload.page === 'number' && payload.page > 0 ? payload.page : safePage,
      totalPages:
        typeof payload.totalPages === 'number' && payload.totalPages >= 0 ? payload.totalPages : 1,
      results: normalizeMediaItems(rawResults, kind.mediaType),
    };
  }

  async function listNetworks(): Promise<SeerrNetwork[]> {
    if (!ctx.isConfigured) {
      return [];
    }
    return [...(await loadNetworks())];
  }

  async function discoverNetwork(id: number, page: number): Promise<SeerrNetworkMediaResponse> {
    if (!isDiscoverNetworkId(id)) {
      throw new SeerrNetworkNotAllowedError(id);
    }
    const { entity, ...rest } = await discoverEntity(NETWORK_KIND, id, page, loadNetworks);
    return { network: entity, ...rest };
  }

  async function listStudios(): Promise<SeerrStudio[]> {
    if (!ctx.isConfigured) {
      return [];
    }
    return [...(await loadStudios())];
  }

  async function discoverStudio(id: number, page: number): Promise<SeerrStudioMediaResponse> {
    if (!isDiscoverStudioId(id)) {
      throw new SeerrStudioNotAllowedError(id);
    }
    const { entity, ...rest } = await discoverEntity(STUDIO_KIND, id, page, loadStudios);
    return { studio: entity, ...rest };
  }

  async function listGenres(mediaType: MediaRequestType): Promise<SeerrGenresResponse> {
    if (!ctx.isConfigured) {
      return { configured: false, mediaType, genres: [] };
    }

    const payload = await ctx.requestJson<RawSeerrGenre[]>(`/api/v1/genres/${mediaType}`);
    const rawGenres = Array.isArray(payload) ? payload : [];
    const genres: SeerrGenre[] = [];
    for (const entry of rawGenres) {
      const name = typeof entry.name === 'string' ? entry.name.trim() : '';
      if (
        typeof entry.id !== 'number' ||
        !Number.isInteger(entry.id) ||
        entry.id <= 0 ||
        name.length === 0
      ) {
        continue;
      }
      genres.push({ id: entry.id, name });
    }

    return { configured: true, mediaType, genres };
  }

  async function discoverByGenre(
    mediaType: MediaRequestType,
    genreId: number,
    page?: number,
  ): Promise<SeerrDiscoverResponse> {
    const safePage = page && page > 0 ? page : 1;
    const feed: MediaFeed = mediaType === 'movie' ? 'movies' : 'tv';

    if (!ctx.isConfigured) {
      return {
        configured: false,
        feed,
        query: '',
        page: 1,
        totalPages: 0,
        results: [],
      };
    }

    const pathname = `/api/v1/discover/${mediaType === 'movie' ? 'movies' : 'tv'}/genre/${genreId}`;
    const payload = await ctx.requestJson<RawSeerrDiscoverPayload>(pathname, {
      searchParams: { page: String(safePage) },
    });
    const rawResults = Array.isArray(payload.results) ? payload.results : [];
    const results = normalizeMediaItems(rawResults, mediaType);

    return {
      configured: true,
      feed,
      query: '',
      page: typeof payload.page === 'number' && payload.page > 0 ? payload.page : safePage,
      totalPages:
        typeof payload.totalPages === 'number' && payload.totalPages >= 0 ? payload.totalPages : 1,
      results,
    };
  }

  return {
    discover,
    discoverHome,
    listNetworks,
    discoverNetwork,
    listStudios,
    discoverStudio,
    listGenres,
    discoverByGenre,
  };
}
