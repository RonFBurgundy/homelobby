import {
  type AuthUser,
  type CreateMediaRequest,
  type CreateMediaRequestResponse,
  type MediaRequestType,
  type RequestStatus,
  type SeerrMediaDetail,
  type SeerrRequestRecord,
  type SeerrRequestsListResponse,
} from '@homelobby/shared';
import { MediaBackendRefusal } from '../../services/mediaBackends/types.js';
import { decideCancel, type CancelDecision } from '../../services/requests/cancelPolicy.js';
import { redactLogError } from '../../services/requests/redact.js';
import { isOpenRequestStatus } from '../../services/requests/viewerRequest.js';
import type { SeerrWatchedRequest } from '../types.js';
import { mapSeerrRequestStatus, mapSeerrStatus } from './normalize/common.js';
import { mapRawRequestItem } from './normalize/requests.js';
import {
  SEERR_BYPASS_QUOTA_MASK,
  SEERR_REQUEST_AS_OTHER_USER_MASK,
  hasSeerrPermission,
} from './permissions.js';
import type { ValidatedCreateOptions } from './requestOptions.js';
import type { SeerrTransport } from './transport.js';
import {
  SeerrHttpError,
  type RawSeerrMediaInfo,
  type RawSeerrRequestItem,
  type RawSeerrRequestsPayload,
  type RawSeerrUser,
} from './types.js';

export interface SeerrRequestsDeps {
  resolveSeerrUserId(
    user: AuthUser,
    opts?: { readonly autoImport?: boolean },
  ): Promise<number | undefined>;
  fetchMediaDetail(
    mediaType: MediaRequestType,
    mediaId: number,
    includeExtras: boolean,
  ): Promise<SeerrMediaDetail | null>;
  /** The title's `mediaInfo`, with the requests made for it. */
  getMediaInfo(mediaType: MediaRequestType, mediaId: number): Promise<RawSeerrMediaInfo | null>;
  validateAndResolveCreateOptions?(
    user: AuthUser,
    input: CreateMediaRequest,
  ): Promise<ValidatedCreateOptions>;
  getViewerPermissions?(user: AuthUser): Promise<number | null>;
  listSeerrUsers?(): Promise<ReadonlyArray<RawSeerrUser>>;
}

/**
 * Where the request itself stands, for cancelling. The display status follows the title, so a
 * pending request for more seasons or a 4K copy would read as available there.
 */
function seerrCancelStatus(item: RawSeerrRequestItem): RequestStatus {
  const status = mapSeerrRequestStatus(item.status);
  switch (status) {
    case 'pending':
    case 'declined':
    case 'failed':
      return status;
    case 'completed':
      return 'available';
    case 'approved': {
      const target = item.is4k ? item.media?.status4k : item.media?.status;
      return mapSeerrStatus(target) === 'available' ? 'available' : 'processing';
    }
  }
}

/** The one cancel predicate for Seerr requests: stamps, create responses and DELETE. */
export function seerrCancelDecision(input: {
  readonly isAdmin: boolean;
  readonly isOwner: boolean;
  readonly item: RawSeerrRequestItem;
}): CancelDecision {
  return decideCancel({
    isAdmin: input.isAdmin,
    isOwner: input.isOwner,
    status: seerrCancelStatus(input.item),
    backendCanStop: true,
  });
}

function isSeerrRequestOwner(
  user: AuthUser,
  seerrUserId: number | undefined,
  item: RawSeerrRequestItem,
): boolean {
  const ownerPlexId = item.requestedBy?.plexId;
  const matchesPlexId =
    user.plexUserId !== null &&
    user.plexUserId.length > 0 &&
    ownerPlexId !== undefined &&
    ownerPlexId !== null &&
    String(ownerPlexId) === user.plexUserId;
  const matchesSeerrId = seerrUserId !== undefined && item.requestedBy?.id === seerrUserId;
  return matchesPlexId || matchesSeerrId;
}

/** One of the viewer's own open requests for a title, stamped with its cancel rights. */
export interface SeerrViewerRequest extends CancelDecision {
  readonly id: number;
  readonly status: RequestStatus;
  readonly createdAt: string;
}

type OwnPendingCheck =
  | {
      readonly verdict: 'ok';
      readonly existing: RawSeerrRequestItem;
      readonly seerrUserId: number | undefined;
    }
  | { readonly verdict: 'not_owned' | 'not_pending' };

export function createSeerrRequests(ctx: SeerrTransport, deps: SeerrRequestsDeps) {
  async function createRequest(
    user: AuthUser,
    input: CreateMediaRequest,
  ): Promise<CreateMediaRequestResponse> {
    if (!ctx.isConfigured) {
      throw new Error('Seerr is not configured');
    }

    const viewerSeerrUserId = await deps.resolveSeerrUserId(user, { autoImport: true });
    if (viewerSeerrUserId === undefined) {
      throw new SeerrHttpError(
        422,
        'Unable to resolve or import Plex user in Seerr; refusing to submit request as admin',
      );
    }

    const wantsOnBehalf =
      input.onBehalfOfSeerrUserId !== undefined &&
      input.onBehalfOfSeerrUserId !== viewerSeerrUserId;
    const wantsBypassQuota = input.ignoreQuota === true;

    let canBypassQuota = false;
    if (wantsOnBehalf || wantsBypassQuota) {
      const permissions = deps.getViewerPermissions
        ? await deps.getViewerPermissions(user)
        : null;
      const canRequestAsOtherUser =
        permissions !== null &&
        hasSeerrPermission(permissions, SEERR_REQUEST_AS_OTHER_USER_MASK);
      canBypassQuota =
        permissions !== null &&
        hasSeerrPermission(permissions, SEERR_BYPASS_QUOTA_MASK);

      if (wantsOnBehalf && !canRequestAsOtherUser) {
        throw new MediaBackendRefusal(
          403,
          'forbidden',
          'You do not have permission to request on behalf of another user',
        );
      }
      if (wantsBypassQuota && !canBypassQuota) {
        throw new MediaBackendRefusal(
          403,
          'forbidden',
          'You do not have permission to bypass user quota',
        );
      }
    }

    let targetSeerrUserId = viewerSeerrUserId;
    if (wantsOnBehalf && input.onBehalfOfSeerrUserId !== undefined) {
      if (deps.listSeerrUsers) {
        const seerrUsers = await deps.listSeerrUsers();
        if (!seerrUsers.some((entry) => entry.id === input.onBehalfOfSeerrUserId)) {
          throw new MediaBackendRefusal(
            400,
            'invalid_request_options',
            'Invalid target user selection',
          );
        }
      }
      targetSeerrUserId = input.onBehalfOfSeerrUserId;
    }

    // Mirrors `seerr-team/seerr` (`server/entity/MediaRequest.ts`, `MovieRequestModal.tsx`,
    // `TvRequestModal.tsx`): advanced override fields are forwarded only when the viewer has
    // REQUEST_ADVANCED / MANAGE_REQUESTS / ADMIN and validated against listed service options.
    const resolvedOptions: ValidatedCreateOptions = deps.validateAndResolveCreateOptions
      ? await deps.validateAndResolveCreateOptions(user, input)
      : { is4k: input.is4k === true };

    const body: Record<string, unknown> = {
      mediaType: input.mediaType,
      mediaId: input.mediaId,
      ...(input.mediaType === 'tv' ? { seasons: input.seasons ?? 'all' } : {}),
      ...(resolvedOptions.is4k ? { is4k: true } : {}),
      ...(resolvedOptions.serverId !== undefined ? { serverId: resolvedOptions.serverId } : {}),
      ...(resolvedOptions.profileId !== undefined ? { profileId: resolvedOptions.profileId } : {}),
      ...(resolvedOptions.rootFolder !== undefined
        ? { rootFolder: resolvedOptions.rootFolder }
        : {}),
      ...(resolvedOptions.languageProfileId !== undefined
        ? { languageProfileId: resolvedOptions.languageProfileId }
        : {}),
      ...(resolvedOptions.tags !== undefined ? { tags: [...resolvedOptions.tags] } : {}),
      ...(canBypassQuota && wantsBypassQuota ? { ignoreQuota: true } : {}),
      userId: targetSeerrUserId,
    };

    let created: RawSeerrRequestItem;
    try {
      created = await ctx.requestJson<RawSeerrRequestItem>('/api/v1/request', {
        method: 'POST',
        body,
      });
    } catch (error) {
      if (error instanceof SeerrHttpError) {
        if (error.status === 409) {
          throw new MediaBackendRefusal(
            409,
            'already_requested',
            'This title has already been requested.',
          );
        }
        if (error.status === 403) {
          const detail = error.message.replace(/^Seerr API error:\s*/i, '').trim();
          throw new MediaBackendRefusal(
            403,
            'forbidden',
            detail || 'Seerr refused this request.',
          );
        }
      }
      throw error;
    }

    return {
      ok: true,
      requestId: typeof created.id === 'number' ? created.id : null,
      status: created.status === 2 ? 'processing' : 'pending',
      ...seerrCancelDecision({
        isAdmin: user.role === 'admin',
        isOwner: targetSeerrUserId === viewerSeerrUserId,
        item: created,
      }),
    };
  }

  async function listRequestsForWatch(take: number): Promise<SeerrWatchedRequest[]> {
    if (!ctx.isConfigured) {
      return [];
    }
    const payload = await ctx.requestJson<RawSeerrRequestsPayload>('/api/v1/request', {
      searchParams: {
        take: String(Math.min(Math.max(take, 1), 100)),
        skip: '0',
        sort: 'modified',
      },
    });
    const rawResults = Array.isArray(payload.results) ? payload.results : [];
    const detailCache = new Map<string, Promise<SeerrMediaDetail | null>>();
    const out: SeerrWatchedRequest[] = [];
    for (const item of rawResults) {
      if (!item || !item.id || item.id <= 0 || !item.media) {
        continue;
      }
      const mediaType: MediaRequestType | null =
        item.media.mediaType === 'movie' || item.media.mediaType === 'tv'
          ? item.media.mediaType
          : null;
      const mediaId = item.media.tmdbId;
      if (!mediaType || !mediaId || mediaId <= 0) {
        continue;
      }
      const hasInlineTitle = (item.media.title ?? item.media.name ?? '').trim().length > 0;
      const fallbackTitle = `${mediaType === 'movie' ? 'Movie' : 'Show'} #${mediaId}`;
      const resolveTitle = async (): Promise<string> => {
        const key = `${mediaType}:${mediaId}`;
        let pending = detailCache.get(key);
        if (!pending) {
          pending = deps.fetchMediaDetail(mediaType, mediaId, false).catch(() => null);
          detailCache.set(key, pending);
        }
        const detail = await pending;
        return detail?.title?.trim() || fallbackTitle;
      };
      const mapped = mapRawRequestItem(item, null);
      if (!mapped) {
        continue;
      }
      const user = item.requestedBy;
      const text = (v: string | null | undefined): string | null => {
        const t = typeof v === 'string' ? v.trim() : '';
        return t.length > 0 ? t : null;
      };
      out.push({
        requestId: mapped.id,
        title: hasInlineTitle ? mapped.title : null,
        ...(hasInlineTitle ? {} : { resolveTitle }),
        status: mapped.status,
        mediaStatus: mapped.mediaStatus,
        seerrUserId: typeof user?.id === 'number' ? user.id : null,
        plexId: user?.plexId !== undefined && user.plexId !== null ? String(user.plexId) : null,
        username: text(user?.plexUsername) ?? text(user?.username) ?? text(user?.displayName),
        email: text(user?.email),
        updatedAt: (typeof item.updatedAt === 'string' && item.updatedAt) || mapped.createdAt,
      });
    }
    return out;
  }

  async function listRequests(
    user: AuthUser,
    params: {
      readonly filter?: string;
      readonly take?: number;
      readonly skip?: number;
      readonly allUsers?: boolean;
    } = {},
  ): Promise<SeerrRequestsListResponse> {
    const adminSeerrUrl = user.role === 'admin' && ctx.trimmedUrl.length > 0 ? ctx.trimmedUrl : null;
    const allUsers = params.allUsers === true && user.role === 'admin';
    const scope = allUsers ? 'all' : 'mine';

    if (!ctx.isConfigured) {
      return {
        configured: false,
        scope,
        totalResults: 0,
        requests: [],
        hasMore: false,
        seerrUrl: adminSeerrUrl,
      };
    }

    const take = Math.min(Math.max(params.take ?? 20, 1), 100);
    const skip = Math.max(params.skip ?? 0, 0);
    const searchParams: Record<string, string> = {
      take: String(take),
      skip: String(skip),
      sort: 'added',
    };
    if (params.filter && params.filter.trim().length > 0) {
      searchParams['filter'] = params.filter.trim();
    }

    const pathname = '/api/v1/request';
    let seerrUserId: number | undefined;
    if (!allUsers) {
      seerrUserId = await deps.resolveSeerrUserId(user);
      if (seerrUserId === undefined) {
        return {
          configured: true,
          scope: 'mine',
          totalResults: 0,
          requests: [],
          hasMore: false,
          seerrUrl: adminSeerrUrl,
        };
      }
      searchParams['requestedBy'] = String(seerrUserId);
    } else {
      // Only feeds `requestedByViewer`; the admin list must survive a failed user lookup.
      seerrUserId = await deps.resolveSeerrUserId(user).catch((err: unknown) => {
        ctx.logWarn(
          { err: redactLogError(err) },
          'Seerr viewer lookup failed; own requests may not be marked in the admin list',
        );
        return undefined;
      });
    }

    const payload = await ctx.requestJson<RawSeerrRequestsPayload>(pathname, { searchParams });
    const rawResults = Array.isArray(payload.results) ? payload.results : [];

    const detailCache = new Map<string, Promise<SeerrMediaDetail | null>>();
    const fetchDetailDeduped = (
      mediaType: MediaRequestType,
      mediaId: number,
    ): Promise<SeerrMediaDetail | null> => {
      const key = `${mediaType}:${mediaId}`;
      const existing = detailCache.get(key);
      if (existing) {
        return existing;
      }
      const promise = deps.fetchMediaDetail(mediaType, mediaId, false).catch(() => null);
      detailCache.set(key, promise);
      return promise;
    };

    const enrichmentTargets: Array<{
      readonly index: number;
      readonly mediaType: MediaRequestType;
      readonly mediaId: number;
    }> = [];

    for (let i = 0; i < rawResults.length; i++) {
      const item = rawResults[i];
      if (!item || !item.id || item.id <= 0 || !item.media) {
        continue;
      }
      const mediaType: MediaRequestType | null =
        item.media.mediaType === 'movie' || item.media.mediaType === 'tv'
          ? item.media.mediaType
          : null;
      const mediaId = item.media.tmdbId;
      if (!mediaType || !mediaId || mediaId <= 0) {
        continue;
      }
      const rawTitle = (item.media.title ?? item.media.name ?? '').trim();
      const hasPoster =
        typeof item.media.posterPath === 'string' && item.media.posterPath.trim().length > 0;
      if (rawTitle.length === 0 || !hasPoster) {
        enrichmentTargets.push({ index: i, mediaType, mediaId });
      }
    }

    const enrichedByIndex = new Map<number, SeerrMediaDetail | null>();
    if (enrichmentTargets.length > 0) {
      const settled = await Promise.allSettled(
        enrichmentTargets.map((t) => fetchDetailDeduped(t.mediaType, t.mediaId)),
      );
      for (let i = 0; i < enrichmentTargets.length; i++) {
        const target = enrichmentTargets[i];
        const result = settled[i];
        if (target && result && result.status === 'fulfilled') {
          enrichedByIndex.set(target.index, result.value);
        }
      }
    }

    const isAdmin = user.role === 'admin';
    const requests: SeerrRequestRecord[] = [];
    for (let i = 0; i < rawResults.length; i++) {
      const item = rawResults[i];
      if (!item || !item.id || item.id <= 0 || !item.media) {
        continue;
      }
      const requestedByViewer = !allUsers || isSeerrRequestOwner(user, seerrUserId, item);
      const mapped = mapRawRequestItem(item, enrichedByIndex.get(i) ?? null, requestedByViewer);
      if (mapped) {
        const cancel = seerrCancelDecision({ isAdmin, isOwner: requestedByViewer, item });
        requests.push({ ...mapped, ...cancel });
      }
    }

    const totalResults =
      typeof payload.pageInfo?.results === 'number' && payload.pageInfo.results >= 0
        ? payload.pageInfo.results
        : requests.length;

    return {
      configured: true,
      scope,
      totalResults,
      requests,
      hasMore: rawResults.length > 0 && skip + rawResults.length < totalResults,
      seerrUrl: adminSeerrUrl,
    };
  }

  /** The viewer's own open requests among those the title's detail payload carries. */
  async function listViewerRequests(
    user: AuthUser,
    mediaType: MediaRequestType,
    mediaId: number,
  ): Promise<SeerrViewerRequest[]> {
    if (!ctx.isConfigured) return [];
    const info = await deps.getMediaInfo(mediaType, mediaId);
    const all = Array.isArray(info?.requests) ? info.requests : [];
    if (all.length === 0) return [];
    const seerrUserId = await deps.resolveSeerrUserId(user);
    const isAdmin = user.role === 'admin';
    const own: SeerrViewerRequest[] = [];
    for (const raw of all) {
      if (!raw.id || !isSeerrRequestOwner(user, seerrUserId, raw)) continue;
      // Requests inside a title's payload do not repeat the title's availability.
      const item: RawSeerrRequestItem = {
        ...raw,
        media: { status: info?.status, status4k: info?.status4k },
      };
      const status = seerrCancelStatus(item);
      if (!isOpenRequestStatus(status)) continue;
      own.push({
        id: raw.id,
        status,
        createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
        ...seerrCancelDecision({ isAdmin, isOwner: true, item }),
      });
    }
    return own;
  }

  async function checkOwnPendingRequest(
    user: AuthUser,
    requestId: number,
  ): Promise<OwnPendingCheck> {
    const existing = await ctx.requestJson<RawSeerrRequestItem>(`/api/v1/request/${requestId}`);
    const seerrUserId = await deps.resolveSeerrUserId(user);

    if (!isSeerrRequestOwner(user, seerrUserId, existing)) {
      return { verdict: 'not_owned' };
    }
    if (existing.status !== 1) {
      return { verdict: 'not_pending' };
    }
    return { verdict: 'ok', existing, seerrUserId };
  }

  async function assertOwnPendingRequest(
    user: AuthUser,
    requestId: number,
  ): Promise<{ readonly existing: RawSeerrRequestItem; readonly seerrUserId: number | undefined }> {
    const check = await checkOwnPendingRequest(user, requestId);
    if (check.verdict !== 'ok') {
      if (check.verdict === 'not_owned') {
        throw new SeerrHttpError(404, 'Request not found');
      }
      throw new SeerrHttpError(409, 'Only pending requests can be changed');
    }
    return { existing: check.existing, seerrUserId: check.seerrUserId };
  }

  async function deleteRequest(user: AuthUser, requestId: number): Promise<{ readonly ok: true }> {
    if (!ctx.isConfigured) {
      throw new Error('Seerr is not configured');
    }

    let existing: RawSeerrRequestItem;
    try {
      existing = await ctx.requestJson<RawSeerrRequestItem>(`/api/v1/request/${requestId}`);
    } catch (error) {
      if (error instanceof SeerrHttpError && error.status === 404) {
        throw new MediaBackendRefusal(404, 'not_found', 'Request not found');
      }
      throw error;
    }

    const isAdmin = user.role === 'admin';
    const seerrUserId = isAdmin ? undefined : await deps.resolveSeerrUserId(user);
    const isOwner = isAdmin ? false : isSeerrRequestOwner(user, seerrUserId, existing);
    // Someone else's request is reported as missing, so ids cannot be probed.
    if (!isAdmin && !isOwner) {
      throw new MediaBackendRefusal(404, 'not_found', 'Request not found');
    }
    const decision = seerrCancelDecision({ isAdmin, isOwner, item: existing });

    if (!decision.canCancel) {
      throw new MediaBackendRefusal(403, 'forbidden', 'Not allowed to cancel this request');
    }

    await ctx.requestJson<unknown>(`/api/v1/request/${requestId}`, {
      method: 'DELETE',
    });

    return { ok: true };
  }

  async function updateRequestSeasons(
    user: AuthUser,
    requestId: number,
    seasons: ReadonlyArray<number>,
  ): Promise<SeerrRequestRecord> {
    if (!ctx.isConfigured) {
      throw new Error('Seerr is not configured');
    }

    const { existing, seerrUserId } = await assertOwnPendingRequest(user, requestId);
    if (existing.media?.mediaType !== 'tv') {
      throw new SeerrHttpError(400, 'Only TV requests have seasons');
    }
    if (seerrUserId === undefined) {
      throw new SeerrHttpError(404, 'Request not found');
    }
    const normalized = Array.from(
      new Set(seasons.filter((n) => Number.isInteger(n) && n > 0)),
    ).sort((a, b) => a - b);
    if (normalized.length === 0) {
      throw new SeerrHttpError(400, 'At least one season is required');
    }

    const body: Record<string, unknown> = {
      mediaType: 'tv',
      seasons: normalized,
      is4k: Boolean(existing.is4k),
      ...(typeof existing.serverId === 'number' ? { serverId: existing.serverId } : {}),
      ...(typeof existing.profileId === 'number' ? { profileId: existing.profileId } : {}),
      ...(typeof existing.rootFolder === 'string' ? { rootFolder: existing.rootFolder } : {}),
    };

    const updated = await ctx.requestJson<RawSeerrRequestItem>(`/api/v1/request/${requestId}`, {
      method: 'PUT',
      body,
      asUserId: seerrUserId,
    });

    const merged: RawSeerrRequestItem = {
      ...existing,
      ...updated,
      media: { ...existing.media, ...(updated.media ?? {}) },
      requestedBy: updated.requestedBy ?? existing.requestedBy,
    };
    const mapped = mapRawRequestItem(merged, null, true);
    if (!mapped) {
      throw new SeerrHttpError(502, 'Seerr returned an unreadable request');
    }
    const cancel = seerrCancelDecision({
      isAdmin: user.role === 'admin',
      isOwner: true,
      item: merged,
    });
    return { ...mapped, ...cancel };
  }

  return {
    createRequest,
    listRequests,
    listRequestsForWatch,
    listViewerRequests,
    deleteRequest,
    updateRequestSeasons,
  };
}
