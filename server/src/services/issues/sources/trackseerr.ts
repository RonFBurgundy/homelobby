import type { AuthUser, CreateIssueRequest, IssueSummary, TrackseerrIssueItem } from '@homelobby/shared';
import { CreateTrackseerrIssueSchema, TrackseerrIssueTypeSchema } from '@homelobby/shared';
import type { MusicRequestProvider } from '../../../providers/index.js';
import { assertKnownDetails, IssueProviderError, type ThreadedIssueProvider } from '../types.js';

const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;

const ISSUE_TYPE_LABELS: Record<string, string> = {
  audio_quality: 'Audio quality',
  corrupted_file: 'Corrupted file',
  wrong_release: 'Wrong release',
  missing_tracks: 'Missing tracks',
  incorrect_tags: 'Incorrect tags',
  request_stuck: 'Request stuck',
  playlist_match: 'Playlist match',
  other: 'Other',
};

function toSummary(item: TrackseerrIssueItem, viewer: AuthUser): IssueSummary {
  const status = item.status.toLowerCase();
  const target =
    item.itemType === 'track' && item.requestId
      ? { kind: 'request', id: item.requestId }
      : item.itemType && item.discoveryId
        ? { kind: item.itemType, id: item.discoveryId }
        : item.requestId
          ? { kind: 'request', id: item.requestId }
          : null;
  const subtitle =
    item.itemType === 'track' && item.artistName && item.albumTitle
      ? `${item.artistName} · ${item.albumTitle}`
      : item.artistName;
  return {
    provider: 'trackseerr',
    id: item.id,
    title: item.title,
    issueType: item.issueType,
    status: status === 'resolved' || status === 'closed' ? 'resolved' : 'open',
    message: item.message,
    reportedBy: item.reporterName ?? viewer.username,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    commentCount: item.commentCount,
    unread: item.unread,
    target,
    subtitle,
    adminNote: null,
  };
}

/**
 * TrackSeerr issues. Ownership is enforced upstream: every call acts as the viewer, so TrackSeerr only
 * returns or accepts the viewer's own issues. Create targets: `request` (a request id) or `album`/`track`
 * (a discovery id), with `title` as the item title and `subtitle` as the artist. `artist` goes unlinked
 * (title = artist name).
 */
export function createTrackseerrIssueProvider(deps: {
  readonly trackseerr: MusicRequestProvider;
}): ThreadedIssueProvider {
  const { trackseerr } = deps;
  return {
    id: 'trackseerr',
    label: 'Music',
    domain: 'music',
    featureIds: ['music'],
    capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: true },
    issueTypes: TrackseerrIssueTypeSchema.options.map((id) => ({
      id,
      label: ISSUE_TYPE_LABELS[id] ?? id,
    })),
    maxMessageLength: 2000,
    isConfigured: () => trackseerr.isConfigured,
    isValidId: (id) => ID_RE.test(id),
    async list(viewer: AuthUser): Promise<IssueSummary[]> {
      const result = await trackseerr.listIssues(viewer);
      return result.items.map((item) => toSummary(item, viewer));
    },
    async create(viewer: AuthUser, input: CreateIssueRequest): Promise<IssueSummary> {
      assertKnownDetails({}, input.details);
      const { kind, id, title, subtitle } = input.target;
      // Artist reports have no upstream record to link to; they go unlinked with the artist name as the title.
      const artistName = kind === 'artist' ? (subtitle ?? title) : undefined;
      const link =
        kind === 'request'
          ? { requestId: id }
          : kind === 'album' || kind === 'track'
            ? { discoveryId: id, itemType: kind }
            : kind === 'artist'
              ? {}
              : null;
      const parsed = CreateTrackseerrIssueSchema.safeParse({
        issueType: input.issueType,
        message: input.message,
        mediaTitle: artistName ?? title,
        artist: artistName ?? subtitle,
        ...(link ?? {}),
      });
      if (link === null || !parsed.success) {
        throw new IssueProviderError(400, 'Invalid issue payload');
      }
      const created = await trackseerr.createIssue(parsed.data, viewer);
      return { ...toSummary(created, viewer), target: { kind, id } };
    },
    thread: (viewer, id) => trackseerr.getIssueThread(viewer, id),
    comment: (viewer, id, body) => trackseerr.addIssueComment(viewer, id, body),
    setStatus: (viewer, id, status) => trackseerr.setIssueStatus(viewer, id, status),
  };
}
