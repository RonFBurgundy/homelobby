import {
  createDefaultRequestStatusRegistry,
  type AuthUser,
  type CreateMediaRequestResponse,
  type MediaAvailabilityStatus,
  type MediaRequestType,
  type RequestStatus,
  type SeerrDiscoverResponse,
  type SeerrHomeResponse,
  type SeerrRequestRecord,
  type SeerrRequestStatus,
  type SeerrRequestsListResponse,
} from '@homelobby/shared';
import type { OmbiClient, OmbiRequest, OmbiUser } from '../../../providers/ombi.js';
import { decideCancel, type CancelDecision } from '../../requests/cancelPolicy.js';
import { redactLogError } from '../../requests/redact.js';
import { MediaBackendRefusal, type MediaRequestBackend } from '../types.js';

const requestStatusRegistry = createDefaultRequestStatusRegistry();

export interface OmbiBackendLogger {
  warn(obj: object, msg: string): void;
}

/** Lower than Seerr's 10 when an admin sets `OMBI_PREFERRED`. */
export const OMBI_MEDIA_BACKEND_PRIORITY = 20;
export const OMBI_PREFERRED_MEDIA_BACKEND_PRIORITY = 5;

const DEFAULT_TAKE = 20;
const MAX_TAKE = 100;

/**
 * Ombi numbers movie requests and TV child requests separately, and Home Lobby's request routes take
 * one integer. Movies map to even numbers and shows to odd ones, so an id says which Ombi list it is in.
 */
export function encodeOmbiRequestId(mediaType: MediaRequestType, id: number): number {
  return id * 2 + (mediaType === 'tv' ? 1 : 0);
}

export function decodeOmbiRequestId(
  encoded: number,
): { readonly mediaType: MediaRequestType; readonly id: number } | null {
  if (!Number.isSafeInteger(encoded) || encoded < 2) return null;
  return encoded % 2 === 1
    ? { mediaType: 'tv', id: (encoded - 1) / 2 }
    : { mediaType: 'movie', id: encoded / 2 };
}

export function ombiNotLinkedMessage(): string {
  return 'Your account is not linked to Ombi. Ask an admin to import your Plex, Jellyfin or Emby account into Ombi; other sign-in methods cannot be linked.';
}

/**
 * Finds the Ombi user for a Home Lobby user, or throws the refusal the user should read.
 * Only an admin may map to an Ombi administrator.
 */
export async function requireOmbiUser(client: OmbiClient, user: AuthUser): Promise<OmbiUser> {
  const lookup = await client.lookupUser(user);
  if (lookup.kind === 'linked') return lookup.user;
  if (lookup.kind === 'admin_blocked') {
    throw new MediaBackendRefusal(
      403,
      'not_linked',
      'Your media-server account is an Ombi administrator. Ask an admin to link you to a regular Ombi user.',
    );
  }
  throw new MediaBackendRefusal(409, 'not_linked', ombiNotLinkedMessage());
}

export function ombiRequestStatus(request: OmbiRequest): SeerrRequestStatus {
  if (request.denied) return 'declined';
  if (request.available) return 'completed';
  if (request.approved) return 'approved';
  return 'pending';
}

function ombiMediaStatus(request: OmbiRequest): MediaAvailabilityStatus {
  if (request.available) return 'available';
  if (request.partlyAvailable) return 'partially_available';
  if (request.approved) return 'processing';
  return 'pending';
}

export function ombiNormalizedStatus(request: OmbiRequest): RequestStatus {
  return requestStatusRegistry.map('ombi', {
    approved: request.approved,
    available: request.available,
    denied: request.denied,
    partlyAvailable: request.partlyAvailable,
  });
}

export function isOmbiRequestOwner(request: OmbiRequest, ombiUser: OmbiUser | null): boolean {
  if (!ombiUser) return false;
  if (ombiUser.id.length > 0 && request.ownerId === ombiUser.id) return true;
  return (
    request.ownerName !== null &&
    request.ownerName.toLowerCase() === ombiUser.userName.toLowerCase()
  );
}

/**
 * Where the request itself stands, for cancelling: one still waiting for approval stays pending
 * even when some of its episodes are already on the server.
 */
export function ombiCancelStatus(request: OmbiRequest): RequestStatus {
  if (!request.approved && !request.denied && !request.available) return 'pending';
  return ombiNormalizedStatus(request);
}

export function ombiCancelDecision(input: {
  readonly isAdmin: boolean;
  readonly isOwner: boolean;
  readonly request: OmbiRequest;
}): CancelDecision {
  return decideCancel({
    isAdmin: input.isAdmin,
    isOwner: input.isOwner,
    status: ombiCancelStatus(input.request),
    backendCanStop: true,
  });
}

export async function deleteOmbiRequest(
  ombi: OmbiClient,
  user: AuthUser,
  requestId: number,
): Promise<{ readonly ok: true }> {
  const decoded = decodeOmbiRequestId(requestId);
  if (!decoded) throw new MediaBackendRefusal(404, 'not_found', 'Request not found');
  const isAdmin = user.role === 'admin';
  const owner = isAdmin ? null : await requireOmbiUser(ombi, user);
  const found = (await ombi.listRequests(null)).find(
    (r) => r.mediaType === decoded.mediaType && r.id === decoded.id,
  );
  if (!found) throw new MediaBackendRefusal(404, 'not_found', 'Request not found');
  const isOwner = isOmbiRequestOwner(found, owner);
  // Someone else's request is reported as missing, so ids cannot be probed.
  if (!isAdmin && !isOwner) throw new MediaBackendRefusal(404, 'not_found', 'Request not found');
  // Ombi only lets its own admins cancel, so Home Lobby enforces the shared cancel policy
  // before calling Ombi's delete endpoint as the API admin principal.
  const decision = ombiCancelDecision({ isAdmin, isOwner, request: found });
  if (!decision.canCancel) {
    throw new MediaBackendRefusal(403, 'forbidden', 'Not allowed to cancel this request');
  }
  await ombi.deleteRequest(decoded.mediaType, decoded.id);
  return { ok: true };
}

function toRecord(
  request: OmbiRequest,
  opts: { readonly isAdmin: boolean; readonly requestedByViewer: boolean },
): SeerrRequestRecord {
  const cancel = ombiCancelDecision({
    isAdmin: opts.isAdmin,
    isOwner: opts.requestedByViewer,
    request,
  });
  return {
    id: encodeOmbiRequestId(request.mediaType, request.id),
    mediaType: request.mediaType,
    mediaId: request.tmdbId,
    title: request.title,
    posterUrl: request.posterUrl,
    releaseDate: request.releaseDate,
    status: ombiRequestStatus(request),
    mediaStatus: ombiMediaStatus(request),
    is4k: false,
    seasons: request.seasons.filter((s) => s > 0),
    requestedBy: request.ownerName,
    requestedByViewer: opts.requestedByViewer,
    canCancel: cancel.canCancel,
    cancelRemovesRecordOnly: cancel.cancelRemovesRecordOnly,
    createdAt: request.requestedAt || new Date(0).toISOString(),
  };
}

const FILTER_TO_STATUS: Readonly<Record<string, SeerrRequestStatus>> = {
  pending: 'pending',
  approved: 'approved',
  processing: 'approved',
  available: 'completed',
  completed: 'completed',
  declined: 'declined',
  denied: 'declined',
};

export function createOmbiMediaBackend(
  ombi: OmbiClient,
  options: { readonly priority?: number; readonly logger?: OmbiBackendLogger } = {},
): MediaRequestBackend {
  /** Ombi's create answer carries no state, so the new request is read back to stamp it. */
  async function cancelFlagsFor(
    user: AuthUser,
    owner: OmbiUser,
    mediaType: MediaRequestType,
    id: number | null,
  ): Promise<CancelDecision> {
    const unknown: CancelDecision = { canCancel: false, cancelRemovesRecordOnly: false };
    if (id === null) return unknown;
    try {
      const found = (await ombi.listRequests(null)).find(
        (r) => r.mediaType === mediaType && r.id === id,
      );
      if (!found) return unknown;
      return ombiCancelDecision({
        isAdmin: user.role === 'admin',
        isOwner: isOmbiRequestOwner(found, owner),
        request: found,
      });
    } catch (err) {
      options.logger?.warn(
        { err: redactLogError(err) },
        'Could not read back the new Ombi request; it is not offered for cancel yet',
      );
      return unknown;
    }
  }

  const unconfiguredList = (): SeerrRequestsListResponse => ({
    configured: false,
    scope: 'mine',
    totalResults: 0,
    requests: [],
    hasMore: false,
    seerrUrl: null,
  });

  async function discover(params: {
    readonly feed: Parameters<MediaRequestBackend['discover']>[0]['feed'];
    readonly query?: string;
    readonly page?: number;
  }): Promise<SeerrDiscoverResponse> {
    const query = (params.query ?? '').trim();
    const page = params.page && params.page > 0 ? params.page : 1;
    if (!ombi.isConfigured) {
      return { configured: false, feed: params.feed, query, page: 1, totalPages: 0, results: [] };
    }
    const { items, hasMore } = await ombi.discover(null, { feed: params.feed, query, page });
    return {
      configured: true,
      feed: params.feed,
      query,
      page,
      totalPages: items.length === 0 ? 0 : hasMore ? page + 1 : page,
      results: items,
    };
  }

  return {
    id: 'ombi',
    label: 'Ombi',
    priority: options.priority ?? OMBI_MEDIA_BACKEND_PRIORITY,
    capabilities: {
      editSeasons: false,
      request4k: false,
      cancelOwn: true,
    },
    viewerCapabilities: async () => ({ request4kMovie: false, request4kTv: false }),
    isConfigured: () => ombi.isConfigured,
    discover,

    async discoverHome(): Promise<SeerrHomeResponse> {
      if (!ombi.isConfigured) return { configured: false, rows: [] };
      const defs = [
        { key: 'trending', title: 'Trending', feed: 'trending' },
        { key: 'movies', title: 'Popular Movies', feed: 'movies' },
        { key: 'upcoming_movies', title: 'Upcoming Movies', feed: 'upcoming_movies' },
        { key: 'tv', title: 'Popular TV', feed: 'tv' },
      ] as const;
      const settled = await Promise.allSettled(defs.map((d) => discover({ feed: d.feed, page: 1 })));
      const rows: SeerrHomeResponse['rows'] = [];
      defs.forEach((def, i) => {
        const result = settled[i];
        if (result?.status === 'fulfilled' && result.value.results.length > 0) {
          rows.push({ key: def.key, title: def.title, feed: def.feed, items: result.value.results });
        }
      });
      return { configured: true, rows };
    },

    async getMediaDetail(mediaType, mediaId) {
      if (!ombi.isConfigured) return null;
      return ombi.getDetail(null, mediaType, mediaId);
    },

    async createRequest(user, input): Promise<CreateMediaRequestResponse> {
      const owner = await requireOmbiUser(ombi, user);
      const outcome =
        input.mediaType === 'movie'
          ? await ombi.requestMovie(owner.userName, input.mediaId)
          : await ombi.requestTv(owner.userName, input.mediaId, input.seasons ?? 'all');
      if (!outcome.ok) {
        const status = outcome.code === 'already_requested' ? 409 : outcome.code === 'quota_exceeded' ? 429 : 422;
        throw new MediaBackendRefusal(status, outcome.code, outcome.message);
      }
      return {
        ok: true,
        requestId:
          outcome.requestId === null ? null : encodeOmbiRequestId(input.mediaType, outcome.requestId),
        status: 'pending',
        ...(await cancelFlagsFor(user, owner, input.mediaType, outcome.requestId)),
      };
    },

    async listRequests(user, params = {}): Promise<SeerrRequestsListResponse> {
      if (!ombi.isConfigured) return unconfiguredList();
      const take = Math.min(Math.max(params.take ?? DEFAULT_TAKE, 1), MAX_TAKE);
      const skip = Math.max(params.skip ?? 0, 0);
      const allUsers = params.allUsers === true && user.role === 'admin';
      const scope = allUsers ? 'all' : 'mine';
      let requests: OmbiRequest[];
      let viewerOmbiUser: OmbiUser | null = null;
      if (allUsers) {
        const [allRequests, lookup] = await Promise.all([
          ombi.listRequests(null),
          // Only feeds `requestedByViewer`; the admin list must survive a failed user lookup.
          ombi.lookupUser(user).catch((err: unknown) => {
            options.logger?.warn(
              { err: redactLogError(err) },
              'Ombi viewer lookup failed; own requests are not marked in the admin list',
            );
            return null;
          }),
        ]);
        requests = allRequests;
        viewerOmbiUser = lookup && lookup.kind === 'linked' ? lookup.user : null;
      } else {
        const lookup = await ombi.lookupUser(user);
        requests = lookup.kind === 'linked' ? await ombi.listRequests(lookup.user.userName) : [];
      }
      const isAdmin = user.role === 'admin';
      const isViewerRequest = (r: OmbiRequest): boolean =>
        !allUsers || isOmbiRequestOwner(r, viewerOmbiUser);
      const wanted = params.filter ? FILTER_TO_STATUS[params.filter.trim().toLowerCase()] : undefined;
      const records = requests
        .map((r) => toRecord(r, { isAdmin, requestedByViewer: isViewerRequest(r) }))
        .filter((r) => wanted === undefined || r.status === wanted);
      return {
        configured: true,
        scope,
        totalResults: records.length,
        requests: records.slice(skip, skip + take),
        hasMore: skip + take < records.length,
        seerrUrl: null,
      };
    },

    async deleteRequest(user, requestId) {
      return deleteOmbiRequest(ombi, user, requestId);
    },
  };
}
