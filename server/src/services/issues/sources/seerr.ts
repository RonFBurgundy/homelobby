import type { AuthUser, CreateIssueRequest, IssueDetailField, IssueSummary } from '@homelobby/shared';
import { CreateSeerrIssueRequestSchema, SeerrIssueTypeSchema } from '@homelobby/shared';
import type { MediaRequestProvider } from '../../../providers/index.js';
import { assertKnownDetails, IssueProviderError, type ThreadedIssueProvider } from '../types.js';

const ISSUE_TYPE_LABELS: Record<string, string> = {
  video: 'Video',
  audio: 'Audio',
  subtitle: 'Subtitles',
  other: 'Other',
};

/** Create target kinds: `media` (legacy) or the media type, so TV-only detail fields can be scoped. */
const CREATE_KINDS: ReadonlySet<string> = new Set(['media', 'movie', 'tv']);

const DETAIL_FIELDS: readonly IssueDetailField[] = [
  { key: 'problemSeason', label: 'Season', type: 'season', appliesTo: ['tv'], min: 0 },
  {
    key: 'problemEpisode',
    label: 'Episode',
    type: 'episode',
    appliesTo: ['tv'],
    dependsOn: 'problemSeason',
    min: 0,
  },
];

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

/**
 * Seerr issues. The Seerr client enforces ownership (it refuses issues the viewer did not create), so
 * this adapter only translates shapes (admins get the all-users list; the client ignores `allUsers` for everyone else). Create targets use `kind: 'media'` with the Seerr media db id.
 */
export function createSeerrIssueProvider(deps: {
  readonly seerr: MediaRequestProvider;
  /** False while another movie and TV backend (Ombi) is active; absent means always on. */
  readonly isActive?: () => boolean;
}): ThreadedIssueProvider {
  const { seerr } = deps;
  const isActive = deps.isActive ?? (() => true);
  return {
    id: 'seerr',
    label: 'Movies & TV',
    domain: 'media',
    featureIds: ['movies_tv'],
    capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: false },
    detailFields: DETAIL_FIELDS,
    maxMessageLength: 500,
    issueTypes: SeerrIssueTypeSchema.options.map((id) => ({ id, label: ISSUE_TYPE_LABELS[id] ?? id })),
    isConfigured: () => seerr.isConfigured && isActive(),
    isValidId: (id) => parseNumericId(id) !== null,
    async list(viewer: AuthUser, ctx): Promise<IssueSummary[]> {
      const result = await seerr.listMyIssues(viewer, { allUsers: ctx.allUsers });
      return result.issues.map((issue) => ({
        provider: 'seerr',
        id: String(issue.id),
        title: issue.mediaTitle,
        issueType: issue.issueType,
        status: issue.status,
        message: issue.message,
        reportedBy: issue.reportedBy ?? viewer.username,
        createdAt: issue.createdAt,
        updatedAt: null,
        commentCount: null,
        unread: null,
        subtitle: issue.subtitle ?? null,
        adminNote: null,
        posterUrl: issue.posterUrl ?? null,
        target:
          issue.mediaType !== null && issue.mediaId !== null
            ? { kind: issue.mediaType, id: String(issue.mediaId) }
            : null,
      }));
    },
    async create(viewer: AuthUser, input: CreateIssueRequest): Promise<IssueSummary> {
      assertKnownDetails({ detailFields: DETAIL_FIELDS }, input.details);
      const mediaDbId = parseNumericId(input.target.id);
      const details = input.details ?? {};
      const parsed = CreateSeerrIssueRequestSchema.safeParse({
        mediaDbId: mediaDbId ?? undefined,
        issueType: input.issueType,
        message: input.message,
        ...(details['problemSeason'] !== undefined ? { problemSeason: details['problemSeason'] } : {}),
        ...(details['problemEpisode'] !== undefined ? { problemEpisode: details['problemEpisode'] } : {}),
      });
      if (!CREATE_KINDS.has(input.target.kind) || !parsed.success) {
        throw new IssueProviderError(400, 'Invalid issue payload');
      }
      const created = await seerr.createIssue(viewer, parsed.data);
      return {
        provider: 'seerr',
        id: created.issueId === null ? '' : String(created.issueId),
        title: input.target.title ?? '',
        issueType: parsed.data.issueType,
        status: 'open',
        message: parsed.data.message,
        reportedBy: viewer.username,
        createdAt: new Date().toISOString(),
        updatedAt: null,
        commentCount: null,
        unread: null,
        subtitle: null,
        adminNote: null,
        posterUrl: null,
        // Create targets carry Seerr's internal media db id; list refreshes supply the TMDB id.
        target: null,
      };
    },
    thread: (viewer, id) => seerr.getIssueThread(viewer, requireNumericId(id)),
    comment: (viewer, id, body) => seerr.addIssueComment(viewer, requireNumericId(id), body),
    setStatus: (viewer, id, status) => seerr.setIssueStatus(viewer, requireNumericId(id), status),
  };
}
