import type Database from 'better-sqlite3';
import { FEATURE_IDS, isRenderableIssuePoster } from '@homelobby/shared';
import type { AuthUser } from '@homelobby/shared';
import {
  countPlexReports,
  insertPlexReport,
  listUnnotifiedPlexReports,
  markPlexReportNotified,
} from '../../db/plexReports.js';
import type { PlexItem, PlexReportsClient } from '../../providers/plexReports.js';
import type { MediaBackendRegistry } from '../mediaBackends/types.js';
import type { AvailabilityWatcher, NotificationLogger, NotificationSourceDefinition } from './types.js';

export const PLEX_NOTIFICATION_SOURCE = 'plex';
export const PLEX_REPORTS_WATCHER_ID = 'plex-reports';
export const PLEX_REPORTS_WATCHER_INTERVAL_MS = 5 * 60_000;
export const PLEX_MISSING_ITEM_TITLE = 'Item no longer in library';
export const PLEX_UNRESOLVED_ITEM_TITLE = "Item couldn't be looked up";
/** Failed sweeps before a report whose item lookup keeps erroring is stored anyway. */
export const PLEX_LOOKUP_MAX_FAILED_SWEEPS = 6;
const MAX_MESSAGE_LENGTH = 2000;
const MAX_USERNAME_LENGTH = 100;

export const plexNotificationSource: NotificationSourceDefinition = {
  source: PLEX_NOTIFICATION_SOURCE,
  label: 'Plex reports',
  emailByDefault: true,
  featureIds: [FEATURE_IDS.moviesTv],
  adminOnly: true,
};

function describeItem(item: PlexItem): { title: string; subtitle: string | null } {
  const isEpisode = item.type === 'episode';
  const isSeason = item.type === 'season';
  const title = isEpisode
    ? (item.grandparentTitle ?? item.title)
    : isSeason
      ? (item.parentTitle ?? item.title)
      : item.title;
  const parts: string[] = [];
  if (isEpisode && item.parentIndex !== null && item.index !== null) {
    parts.push(`Season ${item.parentIndex}, Episode ${item.index}`);
  } else if (isSeason && item.index !== null) {
    parts.push(`Season ${item.index}`);
  }
  if (item.year !== null) parts.push(String(item.year));
  return { title: title || item.title, subtitle: parts.length > 0 ? parts.join(' · ') : null };
}

function mediaTypeOf(type: string): 'movie' | 'tv' | null {
  if (type === 'movie') return 'movie';
  if (type === 'show' || type === 'season' || type === 'episode') return 'tv';
  return null;
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'unknown error';
}

/**
 * Pulls "Report an issue" submissions from plex.tv (one-way) into Home Lobby's own table and tells every
 * admin about each new one. The first sync into an empty table is silent so a backlog never floods inboxes.
 */
export function createPlexReportsWatcher(deps: {
  readonly db: Database.Database;
  readonly client: PlexReportsClient;
  readonly mediaBackends: MediaBackendRegistry;
  readonly listAdmins: () => readonly Pick<AuthUser, 'id'>[];
  /** False while Plex has no server URL/token; the watcher then does nothing and logs nothing. */
  readonly isConfigured: () => boolean;
  /** Maps a plex.tv username to the numeric account id Home Lobby stores for that user, or null. */
  readonly resolveMember: (username: string) => Promise<string | null>;
  readonly logger: Pick<NotificationLogger, 'warn'>;
}): AvailabilityWatcher {
  const { db, client, mediaBackends, logger } = deps;
  /**
   * Null until the first successful sweep decides it; true while a backlog is being imported silently.
   * Silence ends only after a sweep with zero lookup failures, so a report that failed lookup on the first
   * pass is never announced later as if it were new.
   */
  let silentUntilClean: boolean | null = null;
  /** Consecutive failed item lookups per report, in memory only. */
  const lookupFailures = new Map<string, number>();

  return {
    id: PLEX_REPORTS_WATCHER_ID,
    intervalMs: PLEX_REPORTS_WATCHER_INTERVAL_MS,
    async run(ctx): Promise<void> {
      if (!deps.isConfigured()) return;
      let reports;
      let machineId: string;
      try {
        machineId = await client.fetchMachineId();
        reports = await client.fetchReports();
      } catch (err) {
        logger.warn({ watcher: PLEX_REPORTS_WATCHER_ID, err: errMessage(err) }, 'Plex reports sync failed');
        return;
      }

      if (silentUntilClean === null) silentUntilClean = countPlexReports(db) === 0;
      const silent = silentUntilClean;
      const prefix = `server://${machineId}/`;
      let lookupFailed = false;
      let skipped = 0;

      for (const report of reports) {
        if (!report.url.startsWith(prefix)) continue;
        const known = db
          .prepare<[string], { readonly n: number }>('SELECT COUNT(*) AS n FROM plex_reports WHERE report_id = ?')
          .get(report.id);
        if ((known?.n ?? 0) > 0) continue;
        if (lookupFailed) {
          skipped += 1;
          continue;
        }

        const ratingKey = /\/library\/metadata\/(\d+)$/.exec(report.url)?.[1] ?? null;
        let item: PlexItem | null = null;
        let unresolved = false;
        try {
          item = ratingKey ? await client.fetchItem(ratingKey) : null;
          lookupFailures.delete(report.id);
        } catch (err) {
          lookupFailed = true;
          const failures = (lookupFailures.get(report.id) ?? 0) + 1;
          lookupFailures.set(report.id, failures);
          logger.warn(
            { watcher: PLEX_REPORTS_WATCHER_ID, reportId: report.id, failures, err: errMessage(err) },
            'Plex report item lookup failed; will retry',
          );
          if (failures < PLEX_LOOKUP_MAX_FAILED_SWEEPS) continue;
          // Give up on the lookup: store the report so it stops retrying and still reaches admins.
          unresolved = true;
          lookupFailures.delete(report.id);
        }

        const described = unresolved
          ? { title: PLEX_UNRESOLVED_ITEM_TITLE, subtitle: null }
          : item
            ? describeItem(item)
            : { title: PLEX_MISSING_ITEM_TITLE, subtitle: null };
        const mediaType = item ? mediaTypeOf(item.type) : null;
        const tmdbId = item?.tmdbId ?? null;

        let posterUrl: string | null = null;
        if (mediaType && tmdbId !== null) {
          try {
            const summary = await mediaBackends.active()?.getMediaSummary?.(mediaType, tmdbId);
            const candidate = summary?.posterUrl ?? null;
            posterUrl = candidate !== null && isRenderableIssuePoster(candidate) ? candidate : null;
          } catch (err) {
            logger.warn(
              { watcher: PLEX_REPORTS_WATCHER_ID, reportId: report.id, err: errMessage(err) },
              'Plex report poster lookup failed',
            );
          }
        }

        const username = report.username === null ? null : report.username.slice(0, MAX_USERNAME_LENGTH);
        const reporterPlexId = username === null ? null : await deps.resolveMember(username);

        insertPlexReport(db, {
          reportId: report.id,
          ratingKey,
          message: report.message.slice(0, MAX_MESSAGE_LENGTH),
          reporterPlexId,
          reporterPlexGuid: report.userId,
          reporterUsername: username,
          reportedAt: report.date ?? new Date().toISOString(),
          title: described.title,
          subtitle: described.subtitle,
          mediaType,
          tmdbId,
          posterUrl,
          itemMissing: item === null,
          notified: silent,
        });
      }
      if (skipped > 0) {
        logger.warn(
          { watcher: PLEX_REPORTS_WATCHER_ID, skipped },
          'Plex report item lookups paused after a failure; remaining new reports wait for the next sweep',
        );
      }
      if (silent && !lookupFailed) silentUntilClean = false;
      if (silent) return;

      const admins = deps.listAdmins();
      for (const report of listUnnotifiedPlexReports(db)) {
        try {
          for (const admin of admins) {
            await ctx.notify(admin.id, {
              source: PLEX_NOTIFICATION_SOURCE,
              kind: 'report',
              title: `New Plex report: ${report.title}`,
              body: `${report.reporterUsername ?? 'A Plex user'}: ${report.message}`.slice(0, 200),
              link: '#/issues',
              dedupeKey: `plex-report:${report.reportId}`,
            });
          }
          markPlexReportNotified(db, report.reportId);
        } catch (err) {
          // Stays unnotified; the next sweep retries and the dedupeKey keeps resends safe.
          logger.warn(
            { watcher: PLEX_REPORTS_WATCHER_ID, reportId: report.reportId, err: errMessage(err) },
            'Plex report notification failed; will retry',
          );
        }
      }
    },
  };
}
