import type { BookDiscoverItem, RecentRequestItem } from '@homelobby/shared';
import {
  discoverBookRef,
  musicRef,
  requestGroupRef,
  requestTrackRef,
  seerrRef,
} from './refs';
import type { DetailRef } from './types';

/**
 * Adapter that teaches "Recently Requested" cards how to open one request source's detail.
 * Keyed by the request-source id the server stamps on every item (`RecentRequestItem.sourceId`),
 * so two sources sharing a domain never open each other's detail.
 */
export interface RecentRequestRefResolver {
  /** Request-source registry id this resolver handles (e.g. 'seerr'). */
  readonly sourceId: string;
  /** The detail ref for a (non-group) item of this source, or null when it has no detail view. */
  toDetailRef(item: RecentRequestItem): DetailRef | null;
}

export interface RecentRequestRefRegistry {
  /** Throws on a duplicate source id. */
  register(resolver: RecentRequestRefResolver): void;
  get(sourceId: string): RecentRequestRefResolver | undefined;
}

export function createRecentRequestRefRegistry(): RecentRequestRefRegistry {
  const resolvers = new Map<string, RecentRequestRefResolver>();
  return {
    register(resolver) {
      if (resolvers.has(resolver.sourceId)) {
        throw new Error(`Duplicate recent-request ref resolver: ${resolver.sourceId}`);
      }
      resolvers.set(resolver.sourceId, resolver);
    },
    get: (sourceId) => resolvers.get(sourceId),
  };
}

function mediaRecentRequestToDetailRef(req: RecentRequestItem): DetailRef | null {
  if (!req.externalId) {
    return null;
  }
  const numericId = Number(req.externalId);
  if (Number.isFinite(numericId) && numericId > 0) {
    return seerrRef(req.mediaType === 'tv' ? 'tv' : 'movie', numericId);
  }
  return null;
}

export const seerrRecentRequestRefs: RecentRequestRefResolver = {
  sourceId: 'seerr',
  toDetailRef: mediaRecentRequestToDetailRef,
};

export const ombiRecentRequestRefs: RecentRequestRefResolver = {
  sourceId: 'ombi',
  toDetailRef: mediaRecentRequestToDetailRef,
};

export const trackseerrRecentRequestRefs: RecentRequestRefResolver = {
  sourceId: 'trackseerr',
  toDetailRef(req) {
    if (req.mediaType === 'track') {
      return requestTrackRef(req);
    }
    if (req.externalId && (req.mediaType === 'album' || req.mediaType === 'artist')) {
      return musicRef(req.mediaType, req.externalId);
    }
    return null;
  },
};

export const booksRecentRequestRefs: RecentRequestRefResolver = {
  sourceId: 'books',
  toDetailRef(req) {
    if (req.book === null) {
      return null;
    }
    const seed: BookDiscoverItem = {
      id: req.externalId ?? `request-${req.book.requestId}`,
      title: req.title,
      authors: req.book.authors,
      year: req.book.publishYear,
      coverUrl: req.imageUrl,
      description: null,
      rating: null,
      isbn: req.book.isbn,
      seriesName: null,
      seriesPosition: null,
      provider: 'openlibrary',
      genres: [],
    };
    return discoverBookRef(seed, req.book.kind);
  },
};

export function createDefaultRecentRequestRefRegistry(): RecentRequestRefRegistry {
  const registry = createRecentRequestRefRegistry();
  registry.register(seerrRecentRequestRefs);
  registry.register(ombiRecentRequestRefs);
  registry.register(trackseerrRecentRequestRefs);
  registry.register(booksRecentRequestRefs);
  return registry;
}

const defaultRegistry = createDefaultRecentRequestRefRegistry();

/**
 * Detail ref for a "Recently Requested" card, or null when the card has no detail view
 * (unknown source, no resolvable id or payload). Groups open the generic request detail.
 */
export function refFromRecentRequest(
  req: RecentRequestItem,
  registry: RecentRequestRefRegistry = defaultRegistry,
): DetailRef | null {
  if (req.group !== null) {
    return requestGroupRef(req);
  }
  return registry.get(req.sourceId)?.toDetailRef(req) ?? null;
}
