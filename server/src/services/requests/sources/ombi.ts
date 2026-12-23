import { createDefaultRequestStatusRegistry, type RequestStatus } from '@homelobby/shared';
import type { OmbiClient, OmbiRequest } from '../../../providers/ombi.js';
import { encodeOmbiRequestId } from '../../mediaBackends/sources/ombi.js';
import type { RequestSource, SourceRecentRequestItem, WatchedRequest } from '../types.js';

const requestStatusRegistry = createDefaultRequestStatusRegistry();

/**
 * The watcher must see a request until it turns available even when it is long past the newest
 * `take`, otherwise the availability notice is missed. Ombi returns every request in one call anyway.
 */
const WATCH_CAP = 2000;

function statusOf(request: OmbiRequest): RequestStatus {
  return requestStatusRegistry.map('ombi', {
    approved: request.approved,
    available: request.available,
    denied: request.denied,
    partlyAvailable: request.partlyAvailable,
  });
}

export function createOmbiRequestSource(deps: { readonly ombi: OmbiClient }): RequestSource {
  const { ombi } = deps;
  return {
    id: 'ombi',
    label: 'Ombi',
    domain: 'media',
    featureIds: ['movies_tv'],
    mediaTypes: ['movie', 'tv'],
    nativeInbox: false,
    isConfigured: () => ombi.isConfigured,

    async listForWatch(): Promise<WatchedRequest[]> {
      const requests = await ombi.listRequests(null);
      return requests.slice(0, WATCH_CAP).map((r) => ({
        externalId: `${r.mediaType}:${r.id}`,
        owner: {
          integration: 'ombi',
          ...(r.ownerId ? { externalId: r.ownerId } : {}),
          ...(r.ownerName ? { username: r.ownerName } : {}),
        },
        title: r.title,
        status: statusOf(r),
        link: '#/requests',
        updatedAt: r.requestedAt || new Date(0).toISOString(),
      }));
    },

    async listRecent({ viewer, allUsers, take }): Promise<SourceRecentRequestItem[]> {
      let requests: OmbiRequest[];
      if (allUsers) {
        requests = await ombi.listRequests(null);
      } else {
        const lookup = await ombi.lookupUser(viewer);
        if (lookup.kind !== 'linked') return [];
        requests = await ombi.listRequests(lookup.user.userName);
      }
      return requests.slice(0, take).map((r) => ({
        id: `ombi:${encodeOmbiRequestId(r.mediaType, r.id)}`,
        domain: 'media',
        mediaType: r.mediaType,
        externalId: String(r.tmdbId),
        title: r.title,
        subtitle: r.releaseDate ? r.releaseDate.slice(0, 4) : null,
        imageUrl: r.posterUrl,
        status: statusOf(r),
        requestedBy: allUsers ? r.ownerName : viewer.username,
        createdAt: r.requestedAt || new Date(0).toISOString(),
        group: null,
        book: null,
      }));
    },
  };
}
