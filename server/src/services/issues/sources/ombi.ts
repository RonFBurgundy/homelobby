import type { AuthUser, CreateIssueRequest, IssueSummary, IssueThreadResponse } from '@homelobby/shared';
import {
  OmbiIssueError,
  type OmbiClient,
  type OmbiIssue,
  type OmbiIssueCategory,
  type OmbiIssueThread,
} from '../../../providers/ombi.js';
import { IssueProviderError, type ThreadedIssueProvider } from '../types.js';

/** Same ids as Seerr's types so the report form and list read alike whichever backend is active. */
const ISSUE_TYPES: readonly { readonly id: string; readonly label: string }[] = [
  { id: 'video', label: 'Video' },
  { id: 'audio', label: 'Audio' },
  { id: 'subtitle', label: 'Subtitles' },
  { id: 'other', label: 'Other' },
];

const CREATE_KINDS: ReadonlySet<string> = new Set(['movie', 'tv']);
const MAX_MESSAGE_LENGTH = 500;

function parseNumericId(id: string): number | null {
  if (!/^\d+$/.test(id)) return null;
  const n = Number(id);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function requireNumericId(id: string): number {
  const n = parseNumericId(id);
  if (n === null) throw new IssueProviderError(400, 'Invalid issue id');
  return n;
}

/** Ombi categories are admin-defined; pick the one whose name best matches the chosen type. */
function pickCategory(
  categories: readonly OmbiIssueCategory[],
  typeId: string,
): OmbiIssueCategory | undefined {
  const label = ISSUE_TYPES.find((t) => t.id === typeId)?.label.toLowerCase() ?? typeId;
  const named = (needle: string) => categories.find((c) => c.value.toLowerCase().startsWith(needle));
  return named(label.slice(0, 5)) ?? named('other') ?? categories[0];
}

function issueTypeOf(issue: OmbiIssue): string {
  const name = issue.categoryName?.toLowerCase() ?? '';
  return ISSUE_TYPES.find((t) => name.startsWith(t.label.toLowerCase().slice(0, 5)))?.id ?? 'other';
}

function toSummary(issue: OmbiIssue, commentCount: number | null = null): IssueSummary {
  const tmdb = issue.providerId !== null && /^\d+$/.test(issue.providerId) ? issue.providerId : null;
  return {
    provider: 'ombi',
    id: String(issue.id),
    title: issue.title,
    issueType: issueTypeOf(issue),
    status: issue.status,
    message: issue.description || issue.subject,
    reportedBy: issue.reporterName,
    createdAt: issue.createdAt,
    updatedAt: null,
    commentCount,
    unread: null,
    subtitle: null,
    adminNote: null,
    target: issue.mediaType !== 'other' && tmdb !== null ? { kind: issue.mediaType, id: tmdb } : null,
  };
}

function toThread(thread: OmbiIssueThread): IssueThreadResponse {
  const resolved = thread.issue.status === 'resolved';
  return {
    issueId: String(thread.issue.id),
    status: thread.issue.status,
    comments: thread.comments.map((c) => ({ ...c })),
    canReopen: resolved,
    canClose: !resolved,
  };
}

/** Turns the client's refusals into the codes the issue routes send as-is. */
async function mapped<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof OmbiIssueError) {
      throw new IssueProviderError(err.code === 'not_found' ? 404 : 403, err.message);
    }
    throw err;
  }
}

/**
 * Ombi issues. The Ombi client filters to the issues the viewer reported (admins see all) and acts as
 * the viewer's linked Ombi account. Offered only while Ombi is the active movie and TV backend so it
 * never sits beside Seerr's provider in the same domain.
 */
export function createOmbiIssueProvider(deps: {
  readonly ombi: OmbiClient;
  /** True while Ombi is the active media backend. */
  readonly isActive: () => boolean;
}): ThreadedIssueProvider {
  const { ombi, isActive } = deps;
  return {
    id: 'ombi',
    label: 'Movies & TV',
    domain: 'media',
    featureIds: ['movies_tv'],
    capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: false },
    maxMessageLength: MAX_MESSAGE_LENGTH,
    issueTypes: ISSUE_TYPES,
    isConfigured: () => ombi.isConfigured && isActive(),
    isValidId: (id) => parseNumericId(id) !== null,
    async list(viewer: AuthUser, ctx): Promise<IssueSummary[]> {
      const issues = await ombi.listIssues(viewer, { allUsers: ctx.allUsers });
      return issues.map((issue) => toSummary(issue));
    },
    async create(viewer: AuthUser, input: CreateIssueRequest): Promise<IssueSummary> {
      const tmdbId = parseNumericId(input.target.id);
      if (!CREATE_KINDS.has(input.target.kind) || tmdbId === null) {
        throw new IssueProviderError(400, 'Invalid issue payload');
      }
      if (input.details !== undefined && Object.keys(input.details).length > 0) {
        throw new IssueProviderError(400, 'Invalid issue payload');
      }
      const type = ISSUE_TYPES.find((t) => t.id === input.issueType);
      if (!type) throw new IssueProviderError(400, 'Invalid issue payload');
      const category = pickCategory(await ombi.issueCategories(), type.id);
      if (!category) throw new IssueProviderError(400, 'Ombi has no issue categories set up');
      const title = input.target.title?.trim() || `Item ${tmdbId}`;
      const id = await mapped(() =>
        ombi.createIssue(viewer, {
          mediaType: input.target.kind === 'tv' ? 'tv' : 'movie',
          tmdbId,
          title,
          subject: type.label,
          description: input.message,
          categoryId: category.id,
        }),
      );
      return {
        provider: 'ombi',
        id: id === null ? '' : String(id),
        title,
        issueType: type.id,
        status: 'open',
        message: input.message,
        reportedBy: viewer.username,
        createdAt: new Date().toISOString(),
        updatedAt: null,
        commentCount: null,
        unread: null,
        subtitle: null,
        adminNote: null,
        target: { kind: input.target.kind, id: String(tmdbId) },
      };
    },
    thread: (viewer, id) => mapped(async () => toThread(await ombi.getIssue(viewer, requireNumericId(id)))),
    comment: (viewer, id, body) => mapped(() => ombi.commentIssue(viewer, requireNumericId(id), body)),
    setStatus: (viewer, id, status) =>
      mapped(async () => toThread(await ombi.setIssueStatus(viewer, requireNumericId(id), status))),
  };
}
