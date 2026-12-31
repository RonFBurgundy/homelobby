import { createDefaultRequestStatusRegistry, MediaRequestTypeSchema } from '@homelobby/shared';
import type { MediaRequestProvider } from '../../../providers/index.js';
import { SeerrHttpError } from '../../../providers/seerr/types.js';
import { MediaBackendRefusal } from '../../mediaBackends/types.js';
import { RequestCancelRefusal, type RequestSource } from '../types.js';
import { pickViewerRequest } from '../viewerRequest.js';

const requestStatusRegistry = createDefaultRequestStatusRegistry();

function parseSeerrItemId(itemId: string): number | null {
  if (!itemId.startsWith('seerr:')) return null;
  const raw = itemId.slice('seerr:'.length);
  if (!/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function toCancelRefusal(err: MediaBackendRefusal): RequestCancelRefusal {
  const status =
    err.status === 400 || err.status === 403 || err.status === 404 || err.status === 409
      ? err.status
      : 502;
  return new RequestCancelRefusal(status, err.code, err.message);
}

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
        requestedByViewer: r.requestedByViewer ?? !allUsers,
        canCancel: r.canCancel,
        cancelRemovesRecordOnly: r.cancelRemovesRecordOnly,
        createdAt: r.createdAt,
        group: null,
        book: null,
      }));
    },
    async countForViewer({ viewer }) {
      const result = await seerr.listRequests(viewer, { allUsers: false, take: 1 });
      return result.totalResults;
    },
    async findViewerRequest({ viewer, target }) {
      const mediaType = MediaRequestTypeSchema.safeParse(target.mediaType);
      const mediaId = Number(target.externalIds[0]);
      if (!seerr.listViewerRequests || !mediaType.success || !Number.isInteger(mediaId)) {
        return null;
      }
      const own = await seerr.listViewerRequests(viewer, mediaType.data, mediaId);
      return pickViewerRequest(own.map((r) => ({ ...r, id: `seerr:${r.id}` })));
    },
    onCancelled(caches) {
      caches.invalidateMediaHome();
    },
    async cancelRequest({ viewer, itemId }) {
      const requestId = parseSeerrItemId(itemId);
      if (requestId === null) {
        throw new RequestCancelRefusal(404, 'not_found', 'Request not found');
      }
      try {
        await seerr.deleteRequest(viewer, requestId);
      } catch (err) {
        if (err instanceof MediaBackendRefusal) {
          throw toCancelRefusal(err);
        }
        if (err instanceof SeerrHttpError) {
          if (err.status === 404) {
            throw new RequestCancelRefusal(404, 'not_found', 'Request not found');
          }
          if (err.status === 403) {
            throw new RequestCancelRefusal(403, 'forbidden', 'Not allowed to cancel this request');
          }
          if (err.status === 409) {
            throw new RequestCancelRefusal(409, 'conflict', 'Request cannot be cancelled');
          }
        }
        throw err;
      }
    },
  };
}
