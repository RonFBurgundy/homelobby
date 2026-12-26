import type {
  AuthUser,
  CreateSeerrIssueRequest,
  IssueComment,
  IssueThreadResponse,
  MediaRequestType,
  SeerrIssueRecord,
  SeerrIssuesListResponse,
  SeerrMediaDetail,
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
const ENRICH_CONCURRENCY_LIMIT = 8;
const PLACEHOLDER_TITLE_RE = /^(Movie|TV) #\d+$/;

export interface SeerrIssuesDeps {
  resolveSeerrUserId(
    user: AuthUser,
    opts?: { readonly autoImport?: boolean },
  ): Promise<number | undefined>;
  getMediaSummary(
    mediaType: MediaRequestType,
    mediaId: number,
  ): Promise<SeerrMediaDetail | null>;
}

/** Runs `worker` over `items` with at most `limit` concurrent promises. */
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(limit, items.length);

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      const item = items[index];
      if (item !== undefined) {
        results[index] = await worker(item);
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

function buildIssueSubtitle(
  mediaType: MediaRequestType | null,
  item: RawSeerrIssueItem,
  detail: SeerrMediaDetail | null,
): string | null {
  const parts: string[] = [];
  const releaseDate = detail?.releaseDate;
  if (typeof releaseDate === 'string' && /^\d{4}/.test(releaseDate)) {
    parts.push(releaseDate.slice(0, 4));
  }
  if (mediaType === 'tv') {
    const season = item.problemSeason;
    const episode = item.problemEpisode;
    if (typeof season === 'number' && Number.isInteger(season) && season > 0) {
      if (typeof episode === 'number' && Number.isInteger(episode) && episode > 0) {
        parts.push(`Season ${season}, Episode ${episode}`);
      } else {
        parts.push(`Season ${season}`);
      }
    }
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function createSeerrIssues(ctx: SeerrTransport, deps: SeerrIssuesDeps) {
  let listGeneration = 0;
  const issueListCache = new Map<
    string,
    { readonly expiresAt: number; readonly value: SeerrIssuesListResponse }
  >();
  const inFlightLists = new Map<string, Promise<SeerrIssuesListResponse | null>>();

  function invalidateIssueListCache(): void {
    listGeneration += 1;
    issueListCache.clear();
    inFlightLists.clear();
  }

  async function buildIssueList(
    user: AuthUser,
    allUsers: boolean,
  ): Promise<SeerrIssuesListResponse | null> {
    const seerrUserId = allUsers ? 0 : await deps.resolveSeerrUserId(user);
    if (seerrUserId === undefined) {
      return null;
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

    const visibleItems: Array<{
      readonly item: RawSeerrIssueItem;
      readonly id: number;
      readonly mediaType: MediaRequestType | null;
      readonly mediaId: number | null;
      readonly rawTitle: string;
    }> = [];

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

      visibleItems.push({ item, id: item.id, mediaType, mediaId, rawTitle });
    }

    const uniqueTargetMap = new Map<
      string,
      { readonly key: string; readonly mediaType: MediaRequestType; readonly mediaId: number }
    >();
    for (const entry of visibleItems) {
      if (entry.mediaType !== null && entry.mediaId !== null) {
        const key = `${entry.mediaType}:${entry.mediaId}`;
        if (!uniqueTargetMap.has(key)) {
          uniqueTargetMap.set(key, { key, mediaType: entry.mediaType, mediaId: entry.mediaId });
        }
      }
    }

    const detailByKey = new Map<string, SeerrMediaDetail | null>();
    if (uniqueTargetMap.size > 0) {
      const targets = Array.from(uniqueTargetMap.values());
      const fetched = await mapWithConcurrency(targets, ENRICH_CONCURRENCY_LIMIT, async (target) => {
        try {
          return await deps.getMediaSummary(target.mediaType, target.mediaId);
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          ctx.logWarn(
            { mediaType: target.mediaType, mediaId: target.mediaId, err: message },
            'Seerr issue title lookup failed',
          );
          return null;
        }
      });
      for (let i = 0; i < targets.length; i += 1) {
        const target = targets[i];
        if (target) {
          detailByKey.set(target.key, fetched[i] ?? null);
        }
      }
    }

    const issues: SeerrIssueRecord[] = [];
    for (const entry of visibleItems) {
      const { item, id, mediaType, mediaId, rawTitle } = entry;
      const detail =
        mediaType !== null && mediaId !== null
          ? (detailByKey.get(`${mediaType}:${mediaId}`) ?? null)
          : null;
      const detailTitle = detail?.title?.trim() ?? '';
      const usableDetailTitle =
        detailTitle.length > 0 && !PLACEHOLDER_TITLE_RE.test(detailTitle) ? detailTitle : '';
      const mediaTitle =
        rawTitle.length > 0
          ? rawTitle
          : usableDetailTitle.length > 0
            ? usableDetailTitle
            : mediaId !== null
              ? `${mediaType === 'movie' ? 'Movie' : 'TV show'} (TMDB ${mediaId})`
              : 'Unknown title';

      issues.push({
        id,
        issueType: mapSeerrIssueCodeToType(item.issueType),
        status: item.status === 2 ? 'resolved' : 'open',
        message: typeof item.message === 'string' ? item.message : '',
        mediaType,
        mediaId,
        mediaTitle,
        posterUrl: detail?.posterUrl ?? null,
        subtitle: buildIssueSubtitle(mediaType, item, detail),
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

    return { configured: true, issues };
  }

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

    const existing = inFlightLists.get(cacheKey);
    if (existing) {
      const shared = await existing;
      return shared ?? { configured: true, issues: [] };
    }

    const generation = listGeneration;
    const loadPromise = buildIssueList(user, allUsers).then((value) => {
      if (value !== null && generation === listGeneration) {
        issueListCache.set(cacheKey, { expiresAt: Date.now() + ISSUE_LIST_CACHE_TTL_MS, value });
      }
      return value;
    });

    inFlightLists.set(cacheKey, loadPromise);
    try {
      const result = await loadPromise;
      return result ?? { configured: true, issues: [] };
    } finally {
      if (inFlightLists.get(cacheKey) === loadPromise) {
        inFlightLists.delete(cacheKey);
      }
    }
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
    invalidateIssueListCache();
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
    invalidateIssueListCache();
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
    invalidateIssueListCache();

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
