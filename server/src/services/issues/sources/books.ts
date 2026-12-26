import type Database from 'better-sqlite3';
import type {
  AuthUser,
  CreateIssueRequest,
  IssueSummary,
  IssueThreadResponse,
  LocalMediaIssueDomain,
  LocalMediaIssueRecord,
} from '@homelobby/shared';
import {
  CreateLocalMediaIssueRequestSchema,
  FEATURE_IDS,
  LocalMediaIssueTypeSchema,
} from '@homelobby/shared';
import { createMediaIssue, listMediaIssuesForUser, updateMediaIssueStatus } from '../../../db/mediaIssues.js';
import { assertKnownDetails, IssueProviderError, type IssueProvider } from '../types.js';

const KIND_FEATURE_MAP: Readonly<Record<LocalMediaIssueDomain, string>> = {
  book: FEATURE_IDS.books,
  audiobook: FEATURE_IDS.audiobooks,
  comic: FEATURE_IDS.comics,
  podcast: FEATURE_IDS.podcasts,
  music_library_item: FEATURE_IDS.musicLibrary,
};

const KIND_FEATURES: Readonly<Record<string, string>> = KIND_FEATURE_MAP;
const ALL_FEATURE_IDS: readonly string[] = Object.values(KIND_FEATURE_MAP);

const ISSUE_TYPE_LABELS: Record<string, string> = {
  corrupt_file: 'Corrupt file',
  wrong_book: 'Wrong book',
  missing_chapters: 'Missing chapters',
  audio_quality: 'Audio quality',
  metadata: 'Metadata',
  other: 'Other',
};

export function coverUrlFor(domain: string, mediaId: string | null): string | null {
  if (!mediaId || mediaId.startsWith('request:')) return null;
  if (domain === 'book') {
    return /^\d+$/.test(mediaId) ? `/api/books/${mediaId}/cover` : null;
  }
  if (domain === 'audiobook') return `/api/audiobooks/${encodeURIComponent(mediaId)}/cover`;
  if (domain === 'comic' || domain === 'podcast') {
    const sep = mediaId.indexOf(':');
    if (sep <= 0 || sep === mediaId.length - 1) return null;
    const sourceId = mediaId.slice(0, sep);
    const itemId = mediaId.slice(sep + 1);
    const segment = domain === 'comic' ? 'comics' : 'podcasts';
    return `/api/${segment}/${encodeURIComponent(sourceId)}/${encodeURIComponent(itemId)}/cover`;
  }
  return null;
}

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
    posterUrl: record.posterUrl ?? coverUrlFor(record.domain, record.mediaId),
    target: record.mediaId === null ? null : { kind: record.domain, id: record.mediaId },
  };
}

function parseNumericId(id: string): number | null {
  if (!/^\d+$/.test(id)) return null;
  const n = Number(id);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * Home Lobby's own fallback issue tracker (SQLite) for integrations without a native issue system:
 * books, audiobooks, comics, podcasts, and music-library items. Listing is own-issues for users and
 * everything for admins (the existing `listMediaIssuesForUser` rule). There are no threads; an admin
 * can resolve/reopen. Create targets: `book`, `audiobook`, `comic`, `podcast`, or
 * `music_library_item`, with `title` (required) and `subtitle` as the secondary label (author/artist).
 */
export function createBooksIssueProvider(deps: { readonly db: Database.Database }): IssueProvider {
  const { db } = deps;
  return {
    id: 'books',
    label: 'Books',
    domain: 'books',
    kindDomains: KIND_FEATURE_MAP,
    featureIds: ALL_FEATURE_IDS,
    // A summary only carries its kind through its target; without one the provider-level rule applies.
    itemFeatureIds: (issue) => {
      const featureId = issue.target?.kind ? KIND_FEATURES[issue.target.kind] : undefined;
      return featureId ? [featureId] : ALL_FEATURE_IDS;
    },
    targetFeatureIds: (target) => {
      const featureId = KIND_FEATURES[target.kind];
      return featureId ? [featureId] : [];
    },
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
        posterUrl: input.target.posterUrl ?? null,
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
