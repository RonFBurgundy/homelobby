import type Database from 'better-sqlite3';
import type {
  AuthUser,
  CreateIssueRequest,
  IssueSummary,
  IssueThreadResponse,
  LocalMediaIssueRecord,
} from '@homelobby/shared';
import { CreateLocalMediaIssueRequestSchema, LocalMediaIssueTypeSchema } from '@homelobby/shared';
import { createMediaIssue, listMediaIssuesForUser, updateMediaIssueStatus } from '../../../db/mediaIssues.js';
import { assertKnownDetails, IssueProviderError, type IssueProvider } from '../types.js';

const ISSUE_TYPE_LABELS: Record<string, string> = {
  corrupt_file: 'Corrupt file',
  wrong_book: 'Wrong book',
  missing_chapters: 'Missing chapters',
  audio_quality: 'Audio quality',
  metadata: 'Metadata',
  other: 'Other',
};

function toSummary(record: LocalMediaIssueRecord): IssueSummary {
  return {
    provider: 'books',
    id: String(record.id),
    title: record.title,
    issueType: record.issueType,
    status: record.status,
    message: record.message,
    reportedBy: record.username,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    commentCount: null,
    unread: null,
    subtitle: record.author,
    adminNote: record.adminNote,
    target: record.mediaId === null ? null : { kind: record.domain, id: record.mediaId },
  };
}

function parseNumericId(id: string): number | null {
  if (!/^\d+$/.test(id)) return null;
  const n = Number(id);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * Home Lobby's own book/audiobook issues (SQLite). Listing is own-issues for users and everything for
 * admins (the existing `listMediaIssuesForUser` rule). There are no threads; an admin can resolve/reopen.
 * Create targets: `book` or `audiobook`, with `title` (required) and `subtitle` as the author.
 */
export function createBooksIssueProvider(deps: { readonly db: Database.Database }): IssueProvider {
  const { db } = deps;
  return {
    id: 'books',
    label: 'Books',
    domain: 'books',
    featureIds: ['books', 'audiobooks'],
    // A summary only carries its kind through its target; without one the provider-level rule applies.
    itemFeatureIds: (issue) =>
      issue.target?.kind === 'audiobook'
        ? ['audiobooks']
        : issue.target?.kind === 'book'
          ? ['books']
          : ['books', 'audiobooks'],
    targetFeatureIds: (target) => [target.kind === 'audiobook' ? 'audiobooks' : 'books'],
    capabilities: { create: true, threads: false, comment: false, setStatus: true, unread: false },
    issueTypes: LocalMediaIssueTypeSchema.options.map((id) => ({ id, label: ISSUE_TYPE_LABELS[id] ?? id })),
    maxMessageLength: 2000,
    isConfigured: () => true,
    isValidId: (id) => parseNumericId(id) !== null,
    async list(viewer: AuthUser): Promise<IssueSummary[]> {
      return listMediaIssuesForUser(db, viewer).map(toSummary);
    },
    async create(viewer: AuthUser, input: CreateIssueRequest): Promise<IssueSummary> {
      assertKnownDetails({}, input.details);
      const parsed = CreateLocalMediaIssueRequestSchema.safeParse({
        domain: input.target.kind,
        mediaId: input.target.id,
        title: input.target.title,
        author: input.target.subtitle ?? null,
        issueType: input.issueType,
        message: input.message,
      });
      if (!parsed.success) {
        throw new IssueProviderError(400, 'Invalid issue payload');
      }
      return toSummary(createMediaIssue(db, viewer, parsed.data));
    },
    async setStatus(viewer, id, status): Promise<IssueThreadResponse> {
      if (viewer.role !== 'admin') {
        throw new IssueProviderError(403, 'Admin access required');
      }
      const issueId = parseNumericId(id);
      if (issueId === null) {
        throw new IssueProviderError(400, 'Invalid issue id');
      }
      const updated = updateMediaIssueStatus(db, issueId, { status });
      if (!updated) {
        throw new IssueProviderError(404, 'Issue not found');
      }
      return {
        issueId: String(updated.id),
        status: updated.status,
        comments: [],
        canReopen: updated.status === 'resolved',
        canClose: updated.status === 'open',
      };
    },
  };
}
