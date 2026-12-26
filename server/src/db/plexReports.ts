import type Database from 'better-sqlite3';

export type PlexReportStatus = 'open' | 'resolved';

export interface PlexReportRecord {
  readonly reportId: string;
  readonly ratingKey: string | null;
  readonly message: string;
  readonly reporterPlexId: string | null;
  /** plex.tv's own (non-numeric) community user id; kept for reference, never used for matching. */
  readonly reporterPlexGuid: string | null;
  readonly reporterUsername: string | null;
  readonly reportedAt: string;
  readonly title: string;
  readonly subtitle: string | null;
  readonly mediaType: 'movie' | 'tv' | null;
  readonly tmdbId: number | null;
  readonly posterUrl: string | null;
  readonly itemMissing: boolean;
  readonly status: PlexReportStatus;
  readonly resolvedAt: string | null;
  readonly resolvedBy: number | null;
  readonly firstSeenAt: string;
}

export type NewPlexReport = Omit<
  PlexReportRecord,
  'status' | 'resolvedAt' | 'resolvedBy' | 'firstSeenAt' | 'reporterPlexGuid'
> & {
  readonly reporterPlexGuid?: string | null;
  /** False until every admin has been told; defaults to true (nothing left to announce). */
  readonly notified?: boolean;
  readonly firstSeenAt?: string;
};

interface PlexReportRow {
  readonly report_id: string;
  readonly rating_key: string | null;
  readonly message: string;
  readonly reporter_plex_id: string | null;
  readonly reporter_plex_guid: string | null;
  readonly reporter_username: string | null;
  readonly reported_at: string;
  readonly title: string;
  readonly subtitle: string | null;
  readonly media_type: 'movie' | 'tv' | null;
  readonly tmdb_id: number | null;
  readonly poster_url: string | null;
  readonly item_missing: number;
  readonly status: PlexReportStatus;
  readonly resolved_at: string | null;
  readonly resolved_by: number | null;
  readonly first_seen_at: string;
}

function mapRow(row: PlexReportRow): PlexReportRecord {
  return {
    reportId: row.report_id,
    ratingKey: row.rating_key,
    message: row.message,
    reporterPlexId: row.reporter_plex_id,
    reporterPlexGuid: row.reporter_plex_guid,
    reporterUsername: row.reporter_username,
    reportedAt: row.reported_at,
    title: row.title,
    subtitle: row.subtitle,
    mediaType: row.media_type,
    tmdbId: row.tmdb_id,
    posterUrl: row.poster_url,
    itemMissing: row.item_missing === 1,
    status: row.status,
    resolvedAt: row.resolved_at,
    resolvedBy: row.resolved_by,
    firstSeenAt: row.first_seen_at,
  };
}

/** Stores a report the first time it is seen; returns false when it was already stored. */
export function insertPlexReport(db: Database.Database, report: NewPlexReport): boolean {
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO plex_reports
        (report_id, rating_key, message, reporter_plex_id, reporter_plex_guid, reporter_username, reported_at,
         title, subtitle, media_type, tmdb_id, poster_url, item_missing, notified, first_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      report.reportId,
      report.ratingKey,
      report.message,
      report.reporterPlexId,
      report.reporterPlexGuid ?? null,
      report.reporterUsername,
      report.reportedAt,
      report.title,
      report.subtitle,
      report.mediaType,
      report.tmdbId,
      report.posterUrl,
      report.itemMissing ? 1 : 0,
      report.notified === false ? 0 : 1,
      report.firstSeenAt ?? new Date().toISOString(),
    );
  return result.changes > 0;
}

export function listPlexReports(
  db: Database.Database,
  filter: { readonly reporterPlexId?: string } = {},
): PlexReportRecord[] {
  const rows =
    filter.reporterPlexId === undefined
      ? db
          .prepare<[], PlexReportRow>('SELECT * FROM plex_reports ORDER BY reported_at DESC')
          .all()
      : db
          .prepare<[string], PlexReportRow>(
            'SELECT * FROM plex_reports WHERE reporter_plex_id = ? ORDER BY reported_at DESC',
          )
          .all(filter.reporterPlexId);
  return rows.map(mapRow);
}

export function getPlexReport(db: Database.Database, reportId: string): PlexReportRecord | null {
  const row = db
    .prepare<[string], PlexReportRow>('SELECT * FROM plex_reports WHERE report_id = ?')
    .get(reportId);
  return row ? mapRow(row) : null;
}

export function setPlexReportStatus(
  db: Database.Database,
  reportId: string,
  status: PlexReportStatus,
  userId: number,
): PlexReportRecord | null {
  const resolved = status === 'resolved';
  db.prepare(
    'UPDATE plex_reports SET status = ?, resolved_at = ?, resolved_by = ? WHERE report_id = ?',
  ).run(status, resolved ? new Date().toISOString() : null, resolved ? userId : null, reportId);
  return getPlexReport(db, reportId);
}

export function countPlexReports(db: Database.Database): number {
  const row = db.prepare<[], { readonly n: number }>('SELECT COUNT(*) AS n FROM plex_reports').get();
  return row?.n ?? 0;
}

/** Reports stored but not yet announced to every admin (a notify failed or the process stopped mid-way). */
export function listUnnotifiedPlexReports(db: Database.Database): PlexReportRecord[] {
  return db
    .prepare<[], PlexReportRow>('SELECT * FROM plex_reports WHERE notified = 0 ORDER BY reported_at ASC')
    .all()
    .map(mapRow);
}

export function markPlexReportNotified(db: Database.Database, reportId: string): void {
  db.prepare('UPDATE plex_reports SET notified = 1 WHERE report_id = ?').run(reportId);
}
