import type {
  AuthUser,
  CreateTrackseerrIssue,
  IssueComment,
  IssueThreadResponse,
  TrackseerrIssueItem,
  TrackseerrIssuesResponse,
} from '@homelobby/shared';
import { asNum, asStr } from './normalize/common.js';
import type { TrackseerrContext } from './transport.js';

function normalizeIssueItem(raw: Record<string, unknown>): TrackseerrIssueItem {
  return {
    id: String(raw['id'] ?? ''),
    issueType: String(raw['issue_type'] ?? raw['issueType'] ?? 'other'),
    status: String(raw['status'] ?? 'open'),
    title: String(raw['media_title'] ?? raw['title'] ?? ''),
    message: String(raw['problem_details'] ?? raw['message'] ?? ''),
    artistName: asStr(raw['artist'] ?? raw['artist_name'] ?? raw['artistName']),
    albumTitle: asStr(raw['album_title'] ?? raw['albumTitle']),
    createdAt: String(raw['created_at'] ?? raw['createdAt'] ?? ''),
    updatedAt: asStr(raw['updated_at'] ?? raw['updatedAt']),
    commentCount: asNum(raw['comment_count']) ?? 0,
    unread: raw['unread'] === true,
    lastActivityAt: asStr(raw['last_activity_at']),
    reporterName: asStr(raw['username']),
    itemType:
      raw['item_type'] === 'album' || raw['item_type'] === 'track' ? raw['item_type'] : null,
    discoveryId: asStr(raw['discovery_id']),
    requestId: raw['request_id'] == null ? null : String(raw['request_id']),
  };
}

function mapIssueComment(raw: Record<string, unknown>): IssueComment {
  const mine = raw['mine'] === true;
  return {
    id: String(raw['id'] ?? ''),
    body: String(raw['body'] ?? ''),
    authorName: asStr(raw['username']),
    isStaff: raw['is_admin'] === true && !mine,
    mine,
    createdAt: String(raw['created_at'] ?? ''),
  };
}

export function createTrackseerrIssues(ctx: TrackseerrContext) {
  async function listIssues(user?: AuthUser): Promise<TrackseerrIssuesResponse> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return { configured: false, items: [] };
    }
    const payload = await ctx.requestJson<
      { readonly items?: Record<string, unknown>[] } | Record<string, unknown>[]
    >(ctx.resolveUser(user), '/api/issues');
    const rawList = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.items)
        ? payload.items
        : [];
    return {
      configured: true,
      items: rawList.map(normalizeIssueItem).filter((i) => i.id.length > 0),
    };
  }

  async function createIssue(
    payload: CreateTrackseerrIssue,
    user?: AuthUser,
  ): Promise<TrackseerrIssueItem> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const body: Record<string, unknown> = {
      media_title: payload.mediaTitle,
      artist: payload.artist,
      issue_type: payload.issueType,
      problem_details: payload.message,
    };
    if (payload.requestId !== undefined) {
      body['request_id'] = payload.requestId;
    }
    if (payload.discoveryId !== undefined) {
      body['discovery_id'] = payload.discoveryId;
    }
    if (payload.itemType !== undefined) {
      body['item_type'] = payload.itemType;
    }

    const created = await ctx.requestJson<Record<string, unknown>>(
      ctx.resolveUser(user),
      '/api/issues',
      {
        method: 'POST',
        body,
      },
    );
    return normalizeIssueItem(created);
  }

  async function getIssueThread(
    user: AuthUser | undefined,
    issueId: string,
  ): Promise<IssueThreadResponse> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const resolved = ctx.resolveUser(user);
    const encoded = encodeURIComponent(issueId);
    const [issue, comments] = await Promise.all([
      ctx.requestJson<Record<string, unknown>>(resolved, `/api/issues/${encoded}`),
      ctx.requestJson<Record<string, unknown>[]>(resolved, `/api/issues/${encoded}/comments`),
    ]);
    try {
      await ctx.requestJson<unknown>(resolved, `/api/issues/${encoded}/seen`, { method: 'POST' });
    } catch (err) {
      ctx.logger?.warn?.(
        {
          issueId,
          err: err instanceof Error ? err.message : 'Unknown error',
        },
        'TrackSeerr issue seen marker failed',
      );
    }
    const status = String(issue['status'] ?? 'open');
    return {
      issueId: String(issue['id'] ?? issueId),
      status,
      comments: (Array.isArray(comments) ? comments : []).map(mapIssueComment),
      canReopen: status === 'resolved' || status === 'wont_fix',
      canClose: status === 'open' || status === 'in_progress',
    };
  }

  async function addIssueComment(
    user: AuthUser | undefined,
    issueId: string,
    body: string,
  ): Promise<IssueComment> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const created = await ctx.requestJson<Record<string, unknown>>(
      ctx.resolveUser(user),
      `/api/issues/${encodeURIComponent(issueId)}/comments`,
      { method: 'POST', body: { body } },
    );
    return mapIssueComment(created);
  }

  async function setIssueStatus(
    user: AuthUser | undefined,
    issueId: string,
    status: 'open' | 'resolved',
  ): Promise<IssueThreadResponse> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    await ctx.requestJson<unknown>(
      ctx.resolveUser(user),
      `/api/issues/${encodeURIComponent(issueId)}/status`,
      { method: 'POST', body: { status } },
    );
    return getIssueThread(user, issueId);
  }

  return {
    listIssues,
    createIssue,
    getIssueThread,
    addIssueComment,
    setIssueStatus,
  };
}
