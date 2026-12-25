import {
  IssueCommentSchema,
  IssueListResponseSchema,
  IssueSummarySchema,
  IssueThreadResponseSchema,
  type AddIssueCommentRequest,
  type CreateIssueRequest,
  type IssueComment,
  type IssueListResponse,
  type IssueSummary,
  type IssueThreadResponse,
  type UpdateIssueStatusRequest,
} from '@homelobby/shared';
import { requestJson } from './trackseerrApi';
import { mutationHeaders } from './http';

/** Provider ids are opaque slugs registered on the server. */
export type IssueProviderId = string;

function providerUrl(provider: IssueProviderId): string {
  return `/api/issues/${encodeURIComponent(provider)}`;
}

function issueUrl(provider: IssueProviderId, issueId: string, suffix: 'thread' | 'comments' | 'status'): string {
  return `${providerUrl(provider)}/${encodeURIComponent(issueId)}/${suffix}`;
}

function mutationInit(payload: unknown, csrfToken: string): RequestInit {
  return {
    method: 'POST',
    headers: mutationHeaders(csrfToken),
    body: JSON.stringify(payload),
  };
}

export async function fetchIssues(fetchImpl: typeof fetch = fetch): Promise<IssueListResponse> {
  const data = await requestJson('/api/issues', { method: 'GET' }, fetchImpl);
  return IssueListResponseSchema.parse(data);
}

export async function createIssue(
  provider: IssueProviderId,
  payload: CreateIssueRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<IssueSummary> {
  const data = await requestJson(providerUrl(provider), mutationInit(payload, csrfToken), fetchImpl);
  return IssueSummarySchema.parse(data);
}

export async function fetchIssueThread(
  provider: IssueProviderId,
  issueId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<IssueThreadResponse> {
  const data = await requestJson(issueUrl(provider, issueId, 'thread'), { method: 'GET' }, fetchImpl);
  return IssueThreadResponseSchema.parse(data);
}

export async function postIssueComment(
  provider: IssueProviderId,
  issueId: string,
  body: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<IssueComment> {
  const payload: AddIssueCommentRequest = { body };
  const data = await requestJson(issueUrl(provider, issueId, 'comments'), mutationInit(payload, csrfToken), fetchImpl);
  return IssueCommentSchema.parse(data);
}

export async function setIssueStatus(
  provider: IssueProviderId,
  issueId: string,
  status: UpdateIssueStatusRequest['status'],
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<IssueThreadResponse> {
  const payload: UpdateIssueStatusRequest = { status };
  const data = await requestJson(issueUrl(provider, issueId, 'status'), mutationInit(payload, csrfToken), fetchImpl);
  return IssueThreadResponseSchema.parse(data);
}
