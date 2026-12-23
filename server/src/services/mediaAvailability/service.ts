import type {
  SeerrCollection,
  SeerrDiscoverResponse,
  SeerrHomeResponse,
  SeerrMediaDetail,
  SeerrPersonDetail,
  SeerrWatchlistResponse,
} from '@homelobby/shared';
import {
  mediaAvailabilityKey,
  type MediaAvailabilityItem,
  type MediaAvailabilityLogger,
  type MediaAvailabilityQuery,
  type MediaAvailabilitySourceRegistry,
} from './types.js';

/**
 * Raises `unknown` to `available` for titles a registered library holds. Anything else (pending,
 * processing, partially available, an existing `available`) is a request-backend fact and is left
 * alone. A failing source is logged and skipped; the response is never made worse by the overlay.
 */
export interface MediaAvailabilityService {
  overlayItems<T extends MediaAvailabilityItem>(items: readonly T[]): Promise<T[]>;
  overlayDiscover(response: SeerrDiscoverResponse): Promise<SeerrDiscoverResponse>;
  overlayHome(response: SeerrHomeResponse): Promise<SeerrHomeResponse>;
  overlayDetail(detail: SeerrMediaDetail): Promise<SeerrMediaDetail>;
  overlayPerson(person: SeerrPersonDetail): Promise<SeerrPersonDetail>;
  overlayCollection(collection: SeerrCollection): Promise<SeerrCollection>;
  overlayWatchlist(response: SeerrWatchlistResponse): Promise<SeerrWatchlistResponse>;
  /** Items of a response carrying a `results` list (genre, network and studio browse). */
  overlayResults<R extends { readonly results: readonly MediaAvailabilityItem[] }>(response: R): Promise<R>;
}

export interface CreateMediaAvailabilityServiceOptions {
  readonly sources: MediaAvailabilitySourceRegistry;
  readonly logger: MediaAvailabilityLogger;
}

export function createMediaAvailabilityService(
  options: CreateMediaAvailabilityServiceOptions,
): MediaAvailabilityService {
  const { sources, logger } = options;

  async function heldKeys(queries: readonly MediaAvailabilityQuery[]): Promise<ReadonlySet<string>> {
    const held = new Set<string>();
    if (queries.length === 0) return held;
    for (const source of sources.configured()) {
      try {
        for (const key of await source.findAvailable(queries)) held.add(key);
      } catch (err) {
        logger.warn(
          { source: source.id, err: err instanceof Error ? err.message : 'Unknown error' },
          'Media availability lookup failed; continuing without this library',
        );
      }
    }
    return held;
  }

  async function overlayItems<T extends MediaAvailabilityItem>(items: readonly T[]): Promise<T[]> {
    const candidates = items.filter((item) => item.status === 'unknown');
    if (candidates.length === 0) return [...items];
    const unique = new Map<string, MediaAvailabilityQuery>();
    for (const item of candidates) {
      const query = { mediaType: item.mediaType, id: item.id };
      unique.set(mediaAvailabilityKey(query), query);
    }
    const held = await heldKeys([...unique.values()]);
    if (held.size === 0) return [...items];
    return items.map((item) =>
      item.status === 'unknown' && held.has(mediaAvailabilityKey({ mediaType: item.mediaType, id: item.id }))
        ? { ...item, status: 'available' as const }
        : item,
    );
  }

  const service: MediaAvailabilityService = {
    overlayItems,
    overlayResults: async (response) => ({ ...response, results: await overlayItems(response.results) }),
    overlayDiscover: async (response) => ({ ...response, results: await overlayItems(response.results) }),
    async overlayHome(response) {
      const flat = response.rows.flatMap((row) => row.items);
      const overlaid = await overlayItems(flat);
      let offset = 0;
      const rows = response.rows.map((row) => {
        const items = overlaid.slice(offset, offset + row.items.length);
        offset += row.items.length;
        return { ...row, items };
      });
      return { ...response, rows };
    },
    async overlayDetail(detail) {
      if (detail.status !== 'unknown') return detail;
      const [overlaid] = await overlayItems([detail]);
      return overlaid ?? detail;
    },
    overlayPerson: async (person) => ({ ...person, credits: await overlayItems(person.credits) }),
    overlayCollection: async (collection) => ({ ...collection, parts: await overlayItems(collection.parts) }),
    overlayWatchlist: async (response) => ({ ...response, items: await overlayItems(response.items) }),
  };
  return service;
}
