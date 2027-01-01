import type {
  AuthUser,
  CreateMusicBatchResponse,
  CreateMusicRequest,
  CreateMusicRequestResponse,
  MusicRequestRecord,
  MusicRequestsListResponse,
} from '@homelobby/shared';
import { createDefaultRequestStatusRegistry } from '@homelobby/shared';
import { decideCancel, type CancelDecision } from '../../services/requests/cancelPolicy.js';
import { redactLogError } from '../../services/requests/redact.js';
import { TrackseerrForbiddenError, TrackseerrHttpError } from './errors.js';
import {
  normalizeItemType,
  normalizeOptionalString,
  normalizeTrackseerrCoverUrl,
} from './normalize/common.js';
import { normalizeRequestGroup, type RawTrackseerrRequest } from './normalize/requests.js';
import type { TrackseerrContext } from './transport.js';

const REQUEST_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const DELETE_LOOKUP_PAGE_SIZE = 200;
const DELETE_LOOKUP_MAX_PAGES = 50;
const ADMIN_STATUS_TTL_MS = 60_000;
const ADMIN_STATUS_MAX_ENTRIES = 1000;

const requestStatusRegistry = createDefaultRequestStatusRegistry();

/**
 * The one cancel predicate for TrackSeerr records. TrackSeerr lets non-admins delete only rows whose
 * status is literally `pending`, so any other raw value that maps to pending is treated as in progress.
 */
export function trackseerrCancelDecision(input: {
  readonly isAdmin: boolean;
  readonly isOwner: boolean;
  readonly rawStatus: string;
}): CancelDecision {
  const mapped = requestStatusRegistry.map('trackseerr', input.rawStatus);
  const literalPending = input.rawStatus.trim().toLowerCase() === 'pending';
  return decideCancel({
    isAdmin: input.isAdmin,
    isOwner: input.isOwner,
    status: mapped === 'pending' && !literalPending ? 'processing' : mapped,
    backendCanStop: true,
  });
}

function rawRequestStatus(raw: RawTrackseerrRequest): string {
  return typeof raw.status === 'string' && raw.status.length > 0 ? raw.status : 'pending';
}

function toUpstreamMusicRequest(input: CreateMusicRequest): Record<string, unknown> {
  return {
    item_type: input.itemType,
    title: input.title,
    artist: input.artist,
    album: input.album ?? (input.itemType === 'album' ? input.title : null),
    cover_url: input.coverUrl,
    release_date: input.releaseDate,
    foreign_id: input.foreignId,
  };
}

export function createTrackseerrRequests(ctx: TrackseerrContext) {
  const adminStatus = new Map<string, { readonly isAdmin: boolean; readonly expiresAt: number }>();

  /**
   * Admin for cancelling means both a Home Lobby admin and a TrackSeerr admin: TrackSeerr applies the
   * acting user's own flag to DELETE. A failed lookup reads as not an admin and is not cached.
   */
  async function viewerIsAdmin(user: AuthUser): Promise<boolean> {
    const plexId = ctx.linkedPlexId(user);
    if (user.role !== 'admin' || plexId === null) return false;
    const cached = adminStatus.get(plexId);
    if (cached && cached.expiresAt > Date.now()) return cached.isAdmin;
    try {
      const profile = await ctx.requestJson<{ readonly is_admin?: unknown }>(user, '/api/users/me');
      const isAdmin = profile?.is_admin === true;
      adminStatus.delete(plexId);
      const oldest = adminStatus.keys().next();
      if (adminStatus.size >= ADMIN_STATUS_MAX_ENTRIES && !oldest.done) adminStatus.delete(oldest.value);
      adminStatus.set(plexId, { isAdmin, expiresAt: Date.now() + ADMIN_STATUS_TTL_MS });
      return isAdmin;
    } catch (err) {
      ctx.logger?.warn?.(
        { userId: user.id, err: redactLogError(err) },
        'Could not read the TrackSeerr admin status; treating the user as not an admin',
      );
      return false;
    }
  }

  async function createBatchRequest(
    user: AuthUser,
    items: readonly CreateMusicRequest[],
  ): Promise<CreateMusicBatchResponse> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }

    const created = await ctx.requestJson<{ count?: number }>(user, '/api/requests/batch', {
      method: 'POST',
      body: { requests: items.map(toUpstreamMusicRequest) },
    });

    const count =
      typeof created?.count === 'number' && Number.isInteger(created.count) && created.count >= 0
        ? Math.min(created.count, items.length)
        : 0;
    return { ok: true, requested: count, skipped: items.length - count };
  }

  async function createRequest(
    user: AuthUser,
    input: CreateMusicRequest,
  ): Promise<CreateMusicRequestResponse> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }

    const created = await ctx.requestJson<{ id?: string; status?: string }>(user, '/api/requests', {
      method: 'POST',
      body: toUpstreamMusicRequest(input),
    });

    const requestId = typeof created.id === 'string' ? created.id : null;
    const status = typeof created.status === 'string' ? created.status : 'pending';
    return {
      ok: true,
      requestId,
      status,
      ...(requestId === null
        ? { canCancel: false, cancelRemovesRecordOnly: false }
        : trackseerrCancelDecision({
            isAdmin: await viewerIsAdmin(user),
            isOwner: true,
            rawStatus: status,
          })),
    };
  }

  async function listRequests(
    user: AuthUser,
    params: {
      readonly allUsers?: boolean;
      readonly page?: number;
      readonly pageSize?: number;
    } = {},
  ): Promise<MusicRequestsListResponse> {
    const adminTrackseerrUrl =
      user.role === 'admin' && ctx.trimmedUrl.length > 0 ? ctx.trimmedUrl : null;
    const allUsers = params.allUsers === true && user.role === 'admin';
    const scope = allUsers ? 'all' : 'mine';

    if (!ctx.isConfigured) {
      return {
        configured: false,
        scope,
        requests: [],
        total: null,
        hasMore: false,
        trackseerrUrl: adminTrackseerrUrl,
      };
    }

    const viewerPlexId = ctx.linkedPlexId(user);
    if (viewerPlexId === null) {
      return {
        configured: true,
        scope,
        requests: [],
        total: null,
        hasMore: false,
        trackseerrUrl: adminTrackseerrUrl,
      };
    }

    const paged = params.page !== undefined || params.pageSize !== undefined;
    const page = Math.max(Math.floor(params.page ?? 1), 1);
    const pageSize = Math.min(Math.max(Math.floor(params.pageSize ?? 20), 1), 100);
    const searchParams: Record<string, string> | undefined = paged
      ? { page: String(page), page_size: String(pageSize) }
      : undefined;

    const payload = await ctx.requestJson<
      | {
          readonly requests?: RawTrackseerrRequest[];
          readonly total?: number;
        }
      | RawTrackseerrRequest[]
    >(user, '/api/requests', searchParams ? { searchParams } : {});

    const rawRequests = Array.isArray(payload)
      ? payload
      : Array.isArray(payload.requests)
        ? payload.requests
        : [];

    const isAdmin = await viewerIsAdmin(user);
    const requests: MusicRequestRecord[] = [];
    for (const raw of rawRequests) {
      const id = raw.id !== undefined && raw.id !== null ? String(raw.id).trim() : '';
      const title = typeof raw.title === 'string' ? raw.title.trim() : '';
      if (id.length === 0 || title.length === 0) {
        continue;
      }

      const rawUserId =
        raw.user_id !== undefined && raw.user_id !== null ? String(raw.user_id).trim() : null;
      const userId = rawUserId && rawUserId.length > 0 ? rawUserId : null;

      if (!allUsers && userId !== user.plexUserId) {
        continue;
      }

      const requestedByViewer = userId !== null && userId === viewerPlexId;
      const status = rawRequestStatus(raw);
      requests.push({
        id,
        userId,
        requestedBy: null,
        requestedByViewer,
        itemType: normalizeItemType(raw.item_type),
        title,
        artist: typeof raw.artist === 'string' ? raw.artist.trim() : '',
        album: normalizeOptionalString(raw.album),
        ...(normalizeOptionalString(raw.foreign_id) !== null
          ? { foreignId: normalizeOptionalString(raw.foreign_id) }
          : {}),
        coverUrl: normalizeTrackseerrCoverUrl(raw.cover_url),
        status,
        currentQuality: normalizeOptionalString(raw.current_quality),
        statusMessage: normalizeOptionalString(raw.status_message),
        ...trackseerrCancelDecision({
          isAdmin,
          isOwner: requestedByViewer,
          rawStatus: status,
        }),
        createdAt: typeof raw.created_at === 'string' ? raw.created_at : '',
        group: normalizeRequestGroup(raw),
      });
    }

    let total: number | null = null;
    let hasMore = false;
    if (paged) {
      const rawTotal = Array.isArray(payload) ? undefined : payload.total;
      if (typeof rawTotal === 'number' && Number.isFinite(rawTotal) && rawTotal >= 0) {
        total = Math.floor(rawTotal);
        hasMore = page * pageSize < total;
      } else {
        hasMore = rawRequests.length === pageSize;
      }
    }

    return {
      configured: true,
      scope,
      requests,
      total,
      hasMore,
      trackseerrUrl: adminTrackseerrUrl,
    };
  }

  async function deleteRequest(user: AuthUser, requestId: string): Promise<{ readonly ok: true }> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    if (!REQUEST_ID_RE.test(requestId)) {
      throw new Error('Invalid request ID');
    }

    // TrackSeerr has no GET /api/requests/{id}; page through the caller's list (bounded).
    let target: RawTrackseerrRequest | undefined;
    for (let page = 1; page <= DELETE_LOOKUP_MAX_PAGES && !target; page += 1) {
      const payload = await ctx.requestJson<
        | { readonly requests?: RawTrackseerrRequest[]; readonly total?: number }
        | RawTrackseerrRequest[]
      >(user, '/api/requests', {
        searchParams: { page: String(page), page_size: String(DELETE_LOOKUP_PAGE_SIZE) },
      });
      const rawRequests = Array.isArray(payload)
        ? payload
        : Array.isArray(payload.requests)
          ? payload.requests
          : [];
      target = rawRequests.find(
        (r) => r.id !== undefined && r.id !== null && String(r.id).trim() === requestId,
      );
      const total =
        !Array.isArray(payload) && typeof payload.total === 'number' ? payload.total : null;
      const exhausted =
        rawRequests.length < DELETE_LOOKUP_PAGE_SIZE ||
        (total !== null && page * DELETE_LOOKUP_PAGE_SIZE >= total);
      if (exhausted) {
        break;
      }
    }
    const ownerId =
      target && target.user_id !== undefined && target.user_id !== null
        ? String(target.user_id).trim()
        : null;
    const isAdmin = await viewerIsAdmin(user);
    const isOwner = ownerId !== null && ownerId === ctx.linkedPlexId(user);
    // Missing, and someone else's for a non-admin, read the same so ids cannot be probed.
    if (target === undefined || (!isAdmin && !isOwner)) {
      throw new TrackseerrHttpError(404, 'Request not found');
    }
    const allowed = trackseerrCancelDecision({
      isAdmin,
      isOwner,
      rawStatus: rawRequestStatus(target),
    }).canCancel;
    if (!allowed) {
      throw new TrackseerrForbiddenError('Not allowed to remove this request');
    }

    await ctx.requestJson<unknown>(user, `/api/requests/${encodeURIComponent(requestId)}`, {
      method: 'DELETE',
    });

    return { ok: true };
  }

  return {
    createRequest,
    createBatchRequest,
    listRequests,
    deleteRequest,
  };
}
