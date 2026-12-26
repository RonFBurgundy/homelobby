import type { IssueComment, IssueThreadResponse } from '@homelobby/shared';
import type { RawSeerrIssueComment, RawSeerrIssueDetail } from '../types.js';

export function mapSeerrComment(
  raw: RawSeerrIssueComment,
  seerrUserId: number,
  creatorId: number | undefined,
): IssueComment {
  const mine = raw.user?.id === seerrUserId;
  const isStaff = creatorId !== undefined ? raw.user?.id !== creatorId : !mine;
  return {
    id: String(raw.id ?? ''),
    body: typeof raw.message === 'string' ? raw.message : '',
    authorName: raw.user?.displayName ?? raw.user?.plexUsername ?? raw.user?.username ?? null,
    isStaff,
    mine,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
  };
}

export function mapSeerrThread(
  issueId: number,
  issue: RawSeerrIssueDetail,
  seerrUserId: number,
): IssueThreadResponse {
  const resolved = issue.status === 2;
  const comments = (Array.isArray(issue.comments) ? issue.comments : [])
    .map((c) => mapSeerrComment(c, seerrUserId, issue.createdBy?.id))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return {
    issueId: String(issueId),
    status: resolved ? 'resolved' : 'open',
    comments,
    canReopen: resolved,
    canClose: !resolved,
  };
}
