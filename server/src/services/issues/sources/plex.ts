import type Database from 'better-sqlite3';
import type { AuthUser, IssueSummary, IssueThreadResponse } from '@homelobby/shared';
import {
  getPlexReport,
  listPlexReports,
  setPlexReportStatus,
  type PlexReportRecord,
} from '../../../db/plexReports.js';
import { IssueProviderError, type IssueProvider } from '../types.js';

function toSummary(report: PlexReportRecord): IssueSummary {
  return {
    provider: 'plex',
    id: report.reportId,
    title: report.title,
    issueType: 'other',
    status: report.status,
    message: report.message,
    reportedBy: report.reporterUsername,
    createdAt: report.reportedAt,
    updatedAt: report.resolvedAt,
    commentCount: null,
    unread: null,
    subtitle: report.subtitle,
    adminNote: null,
    posterUrl: report.posterUrl,
    target:
      report.mediaType !== null && report.tmdbId !== null
        ? { kind: report.mediaType, id: String(report.tmdbId) }
        : null,
  };
}

/**
 * Reports Plex users filed on plex.tv, synced into Home Lobby's own table. Read-only toward Plex: the
 * open/resolved state lives here. Admins see every report; a Plex user sees only their own.
 */
export function createPlexIssueProvider(deps: {
  readonly db: Database.Database;
  readonly isConfigured: () => boolean;
}): IssueProvider {
  const { db } = deps;
  return {
    id: 'plex',
    label: 'Plex',
    domain: 'media',
    featureIds: ['movies_tv'],
    capabilities: { create: false, threads: false, comment: false, setStatus: true, unread: false },
    issueTypes: [{ id: 'other', label: 'Plex report' }],
    maxMessageLength: 500,
    isConfigured: deps.isConfigured,
    isValidId: (id) => id.length > 0 && id.length <= 200 && /^[A-Za-z0-9_-]+$/.test(id),
    async list(viewer: AuthUser, ctx): Promise<IssueSummary[]> {
      if (viewer.role === 'admin' && ctx.allUsers) {
        return listPlexReports(db).map(toSummary);
      }
      if (viewer.plexUserId === null) return [];
      // reporter_plex_id is the numeric plex.tv account id (resolved by username at sync), same as users.plex_user_id.
      return listPlexReports(db, { reporterPlexId: viewer.plexUserId }).map(toSummary);
    },
    async setStatus(viewer, id, status): Promise<IssueThreadResponse> {
      if (viewer.role !== 'admin') {
        throw new IssueProviderError(403, 'Only admins can change a Plex report');
      }
      if (!getPlexReport(db, id)) throw new IssueProviderError(404, 'Issue not found');
      const updated = setPlexReportStatus(db, id, status, viewer.id);
      const resolved = updated?.status === 'resolved';
      return {
        issueId: id,
        status: resolved ? 'resolved' : 'open',
        comments: [],
        canReopen: resolved,
        canClose: !resolved,
      };
    },
  };
}
