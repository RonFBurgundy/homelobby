import type {
  AuthUser,
  CreateSeerrIssueRequest,
  IssueComment,
  IssueThreadResponse,
  MediaRequestType,
  SeerrIssueRecord,
  SeerrIssuesListResponse,
} from '@homelobby/shared';
import { mapSeerrIssueCodeToType, mapSeerrIssueTypeToCode } from './normalize/common.js';
import { mapSeerrThread } from './normalize/issues.js';
import type { SeerrTransport } from './transport.js';
import {
  SeerrHttpError,
  type RawSeerrIssueDetail,
  type RawSeerrIssueItem,
  type RawSeerrIssuesPayload,
} from './types.js';

const ISSUE_LIST_CACHE_TTL_MS = 30_000;

export interface SeerrIssuesDeps {
  resolveSeerrUserId(
    user: AuthUser,
    opts?: { readonly autoImport?: boolean },
  ): Promise<number | undefined>;
}

export function createSeerrIssues(ctx: SeerrTransport, deps: SeerrIssuesDeps) {
  const issueListCache = new Map<
    string,
    { readonly expiresAt: number; readonly value: SeerrIssuesListResponse }
  >();

  async function listMyIssues(
    user: AuthUser,
    opts?: { readonly allUsers?: boolean },
  ): Promise<SeerrIssuesListResponse> {
    if (!ctx.isConfigured) {
      return { configured: false, issues: [] };
    }

    const allUsers = opts?.allUsers === true && user.role === 'admin';
    const cacheKey = allUsers ? 'all' : `user:${user.id}`;
    const cached = issueListCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }

    const seerrUserId = allUsers ? 0 : await deps.resolveSeerrUserId(user);
    if (seerrUserId === undefined) {
      return { configured: true, issues: [] };
    }

    const pageSize = 100;
    const maxPages = 10;
    const rawResults: RawSeerrIssueItem[] = [];
    for (let page = 0; page < maxPages; page += 1) {
      const payload = await ctx.requestJson<RawSeerrIssuesPayload>('/api/v1/issue', {
        searchParams: {
          take: String(pageSize),
          skip: String(page * pageSize),
          sort: 'added',
          filter: 'all',
        },
      });
      const pageResults = Array.isArray(payload.results) ? payload.results : [];
      rawResults.push(...pageResults);
      const totalPages = payload.pageInfo?.pages;
      const lastByInfo = typeof totalPages === 'number' && page + 1 >= totalPages;
      if (pageResults.length < pageSize || lastByInfo) {
        break;
      }
      if (page + 1 === maxPages) {
        ctx.logWarn({ seerrUserId, pages: maxPages }, 'Seerr issue listing truncated');
      }
    }

    const issues: SeerrIssueRecord[] = [];
    for (const item of rawResults) {
      if (typeof item.id !== 'number' || !Number.isInteger(item.id) || item.id <= 0) {
        continue;
      }
      const creatorId = item.createdBy?.id;
      const creatorPlexId = item.createdBy?.plexId;
      const matchesSeerrId = creatorId === seerrUserId;
      const matchesPlexId =
        creatorPlexId !== undefined &&
        creatorPlexId !== null &&
        String(creatorPlexId) === user.plexUserId;
      if (!allUsers && !matchesSeerrId && !matchesPlexId) {
        continue;
      }

      const mediaType: MediaRequestType | null =
        item.media?.mediaType === 'movie' || item.media?.mediaType === 'tv'
          ? item.media.mediaType
          : null;
      const mediaId =
        typeof item.media?.tmdbId === 'number' &&
        Number.isInteger(item.media.tmdbId) &&
        item.media.tmdbId > 0
          ? item.media.tmdbId
          : null;
      const rawTitle = (item.media?.title ?? item.media?.name ?? '').trim();
      const mediaTitle =
        rawTitle.length > 0 ? rawTitle : mediaId !== null ? `Media #${mediaId}` : 'Unknown';

      issues.push({
        id: item.id,
        issueType: mapSeerrIssueCodeToType(item.issueType),
        status: item.status === 2 ? 'resolved' : 'open',
        message: typeof item.message === 'string' ? item.message : '',
        mediaType,
        mediaId,
        mediaTitle,
        createdAt:
          typeof item.createdAt === 'string' && item.createdAt.length > 0
            ? item.createdAt
            : new Date().toISOString(),
        ...(allUsers
          ? {
              reportedBy:
                (
                  item.createdBy?.displayName ??
                  item.createdBy?.username ??
                  item.createdBy?.plexUsername ??
                  ''
                ).trim() || null,
            }
          : {}),
      });
    }

    const value: SeerrIssuesListResponse = { configured: true, issues };
    issueListCache.set(cacheKey, { expiresAt: Date.now() + ISSUE_LIST_CACHE_TTL_MS, value });
    return value;
  }

  /** Ownership-checked fetch. `adminSeesAll` lets admins read/comment on any issue; status changes never pass it. */
  async function fetchOwnedIssue(
    user: AuthUser,
    issueId: number,
    opts: { readonly adminSeesAll?: boolean } = {},
  ): Promise<{
    readonly seerrUserId: number;
    readonly issue: RawSeerrIssueDetail;
  }> {
    if (!ctx.isConfigured) {
      throw new Error('Seerr is not configured');
    }
    const seerrUserId = await deps.resolveSeerrUserId(user);
    if (seerrUserId === undefined) {
      throw new SeerrHttpError(404, 'Issue not found');
    }
    const issue = await ctx.requestJson<RawSeerrIssueDetail>(`/api/v1/issue/${issueId}`, {
      asUserId: seerrUserId,
    });
    const creatorPlexId = issue.createdBy?.plexId;
    const matchesSeerrId = issue.createdBy?.id === seerrUserId;
    const matchesPlexId =
      creatorPlexId !== undefined &&
      creatorPlexId !== null &&
      String(creatorPlexId) === user.plexUserId;
    const adminAccess = opts.adminSeesAll === true && user.role === 'admin';
    if (!matchesSeerrId && !matchesPlexId && !adminAccess) {
      throw new SeerrHttpError(404, 'Issue not found');
    }
    return { seerrUserId, issue };
  }

  async function getIssueThread(user: AuthUser, issueId: number): Promise<IssueThreadResponse> {
    const { seerrUserId, issue } = await fetchOwnedIssue(user, issueId, { adminSeesAll: true });
    return mapSeerrThread(issueId, issue, seerrUserId);
  }

  async function addIssueComment(
    user: AuthUser,
    issueId: number,
    body: string,
  ): Promise<IssueComment> {
    const { seerrUserId } = await fetchOwnedIssue(user, issueId, { adminSeesAll: true });
    await ctx.requestJson<unknown>(`/api/v1/issue/${issueId}/comment`, {
      method: 'POST',
      body: { message: body },
      asUserId: seerrUserId,
    });
    issueListCache.clear();
    const refreshed = await fetchOwnedIssue(user, issueId, { adminSeesAll: true });
    const thread = mapSeerrThread(issueId, refreshed.issue, refreshed.seerrUserId);
    const persisted = [...thread.comments].reverse().find((c) => c.mine && c.body === body);
    if (!persisted) {
      throw new SeerrHttpError(502, 'Seerr did not return the new comment');
    }
    return persisted;
  }

  async function setIssueStatus(
    user: AuthUser,
    issueId: number,
    status: 'open' | 'resolved',
  ): Promise<IssueThreadResponse> {
    const { seerrUserId } = await fetchOwnedIssue(user, issueId);
    await ctx.requestJson<unknown>(`/api/v1/issue/${issueId}/${status}`, {
      method: 'POST',
      asUserId: seerrUserId,
    });
    issueListCache.clear();
    return getIssueThread(user, issueId);
  }

  async function createIssue(
    user: AuthUser,
    input: CreateSeerrIssueRequest,
  ): Promise<{ readonly ok: true; readonly issueId: number | null }> {
    if (!ctx.isConfigured) {
      throw new Error('Seerr is not configured');
    }

    const code = mapSeerrIssueTypeToCode(input.issueType);
    const seerrUserId = await deps.resolveSeerrUserId(user, { autoImport: true });
    if (seerrUserId === undefined) {
      throw new SeerrHttpError(
        422,
        'Unable to resolve or import Plex user in Seerr; refusing to submit issue as admin',
      );
    }
    const body: Record<string, unknown> = {
      issueType: code,
      message: input.message,
      mediaId: input.mediaDbId,
      ...(input.problemSeason !== undefined ? { problemSeason: input.problemSeason } : {}),
      ...(input.problemEpisode !== undefined ? { problemEpisode: input.problemEpisode } : {}),
      userId: seerrUserId,
    };

    const created = await ctx.requestJson<{ id?: number }>('/api/v1/issue', {
      method: 'POST',
      body,
    });
    issueListCache.clear();

    return {
      ok: true,
      issueId:
        typeof created?.id === 'number' && Number.isInteger(created.id) && created.id > 0
          ? created.id
          : null,
    };
  }

  return {
    listMyIssues,
    getIssueThread,
    addIssueComment,
    setIssueStatus,
    createIssue,
  };
}
