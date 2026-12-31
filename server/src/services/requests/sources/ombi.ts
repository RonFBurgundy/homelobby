import type { OmbiClient, OmbiRequest, OmbiUser } from '../../../providers/ombi.js';
import {
  deleteOmbiRequest,
  encodeOmbiRequestId,
  isOmbiRequestOwner,
  ombiCancelDecision,
  ombiCancelStatus,
  ombiNormalizedStatus,
} from '../../mediaBackends/sources/ombi.js';
import { MediaBackendRefusal } from '../../mediaBackends/types.js';
import {
  RequestCancelRefusal,
  type RequestSource,
  type SourceRecentRequestItem,
  type WatchedRequest,
} from '../types.js';
import { isOpenRequestStatus, pickViewerRequest } from '../viewerRequest.js';

/**
 * The watcher must see a request until it turns available even when it is long past the newest
 * `take`, otherwise the availability notice is missed. Ombi returns every request in one call anyway.
 */
const WATCH_CAP = 2000;

function parseOmbiItemId(itemId: string): number | null {
  if (!itemId.startsWith('ombi:')) return null;
  const raw = itemId.slice('ombi:'.length);
  if (!/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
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
        status: ombiNormalizedStatus(r),
        link: '#/requests',
        updatedAt: r.requestedAt || new Date(0).toISOString(),
      }));
    },

    async listRecent({ viewer, allUsers, take, log }): Promise<SourceRecentRequestItem[]> {
      const isAdmin = viewer.role === 'admin';
      let requests: OmbiRequest[];
      let viewerOmbiUser: OmbiUser | null = null;
      if (allUsers) {
        const [allRequests, lookup] = await Promise.all([
          ombi.listRequests(null),
          // Only feeds `requestedByViewer`; the admin feed must survive a failed user lookup.
          ombi.lookupUser(viewer).catch((err: unknown) => {
            log.warn(
              { err: err instanceof Error ? err.message : String(err) },
              'Ombi viewer lookup failed; own requests are not marked in the admin feed',
            );
            return null;
          }),
        ]);
        requests = allRequests;
        viewerOmbiUser = lookup && lookup.kind === 'linked' ? lookup.user : null;
      } else {
        const lookup = await ombi.lookupUser(viewer);
        if (lookup.kind !== 'linked') return [];
        viewerOmbiUser = lookup.user;
        requests = await ombi.listRequests(lookup.user.userName);
      }
      return requests.slice(0, take).map((r) => {
        const requestedByViewer = !allUsers || isOmbiRequestOwner(r, viewerOmbiUser);
        const { canCancel, cancelRemovesRecordOnly } = ombiCancelDecision({
          isAdmin,
          isOwner: requestedByViewer,
          request: r,
        });
        return {
          id: `ombi:${encodeOmbiRequestId(r.mediaType, r.id)}`,
          domain: 'media',
          mediaType: r.mediaType,
          externalId: String(r.tmdbId),
          title: r.title,
          subtitle: r.releaseDate ? r.releaseDate.slice(0, 4) : null,
          imageUrl: r.posterUrl,
          status: ombiNormalizedStatus(r),
          requestedBy: allUsers ? r.ownerName : viewer.username,
          requestedByViewer,
          canCancel,
          cancelRemovesRecordOnly,
          createdAt: r.requestedAt || new Date(0).toISOString(),
          group: null,
          book: null,
        };
      });
    },

    async countForViewer({ viewer }) {
      const lookup = await ombi.lookupUser(viewer);
      if (lookup.kind !== 'linked') return 0;
      // Ombi has no paging here: the owner-scoped list is complete.
      return (await ombi.listRequests(lookup.user.userName)).length;
    },
    async findViewerRequest({ viewer, target }) {
      const lookup = await ombi.lookupUser(viewer);
      if (lookup.kind !== 'linked') return null;
      const requests = await ombi.listRequests(lookup.user.userName);
      const isAdmin = viewer.role === 'admin';
      return pickViewerRequest(
        requests
          .filter(
            (r) =>
              r.mediaType === target.mediaType &&
              target.externalIds.includes(String(r.tmdbId)) &&
              isOmbiRequestOwner(r, lookup.user) &&
              isOpenRequestStatus(ombiCancelStatus(r)),
          )
          .map((r) => ({
            id: `ombi:${encodeOmbiRequestId(r.mediaType, r.id)}`,
            status: ombiCancelStatus(r),
            createdAt: r.requestedAt,
            ...ombiCancelDecision({ isAdmin, isOwner: true, request: r }),
          })),
      );
    },
    onCancelled(caches) {
      caches.invalidateMediaHome();
    },
    async cancelRequest({ viewer, itemId }): Promise<void> {
      const encodedId = parseOmbiItemId(itemId);
      if (encodedId === null) {
        throw new RequestCancelRefusal(404, 'not_found', 'Request not found');
      }
      try {
        await deleteOmbiRequest(ombi, viewer, encodedId);
      } catch (err) {
        if (err instanceof MediaBackendRefusal) {
          const status =
            err.status === 400 || err.status === 403 || err.status === 404 || err.status === 409
              ? err.status
              : 502;
          throw new RequestCancelRefusal(status, err.code, err.message);
        }
        throw err;
      }
    },
  };
}
