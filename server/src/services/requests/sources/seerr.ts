import { createDefaultRequestStatusRegistry } from '@homelobby/shared';
import type { MediaRequestProvider } from '../../../providers/index.js';
import type { RequestSource } from '../types.js';

const requestStatusRegistry = createDefaultRequestStatusRegistry();

export function createSeerrRequestSource(deps: { readonly seerr: MediaRequestProvider }): RequestSource {
  const { seerr } = deps;
  return {
    id: 'seerr',
    label: 'Seerr',
    domain: 'media',
    featureIds: ['movies_tv'],
    mediaTypes: ['movie', 'tv'],
    nativeInbox: false,
    isConfigured: () => seerr.isConfigured,
    async listForWatch({ take }) {
      const items = await seerr.listRequestsForWatch(take);
      return items.map((r) => ({
        externalId: String(r.requestId),
        owner: {
          integration: 'seerr',
          ...(r.seerrUserId !== null ? { externalId: String(r.seerrUserId) } : {}),
          ...(r.username ? { username: r.username } : {}),
          ...(r.email ? { email: r.email } : {}),
          ...(r.plexId ? { alternates: [{ integration: 'plex', externalId: r.plexId }] } : {}),
        },
        title: r.title,
        ...(r.resolveTitle ? { resolveTitle: r.resolveTitle } : {}),
        status: requestStatusRegistry.map('seerr', { status: r.status, mediaStatus: r.mediaStatus }),
        link: '#/requests',
        updatedAt: r.updatedAt,
      }));
    },
    async listRecent({ viewer, allUsers, take }) {
      const result = await seerr.listRequests(viewer, { allUsers, take });
      return result.requests.map((r) => ({
        id: `seerr:${r.id}`,
        domain: 'media',
        mediaType: r.mediaType,
        externalId: String(r.mediaId),
        title: r.title,
        subtitle: r.releaseDate ? r.releaseDate.slice(0, 4) : null,
        imageUrl: r.posterUrl,
        status: requestStatusRegistry.map('seerr', { status: r.status, mediaStatus: r.mediaStatus }),
        requestedBy: allUsers ? r.requestedBy : viewer.username,
        createdAt: r.createdAt,
        group: null,
        book: null,
      }));
    },
  };
}
