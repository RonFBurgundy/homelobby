import type Database from 'better-sqlite3';
import type { Announcement, AnnouncementInput, BannerSeverity } from '@homelobby/shared';

interface AnnouncementRow {
  id: number;
  severity: BannerSeverity;
  title: string;
  body: string;
  starts_at: string | null;
  ends_at: string | null;
  dismissible: number;
  created_at: string;
  updated_at: string;
}

function mapRow(row: AnnouncementRow): Announcement {
  return {
    id: row.id,
    severity: row.severity,
    title: row.title,
    body: row.body,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    dismissible: row.dismissible === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Normalises a parsed instant to ISO so stored windows compare consistently. */
function iso(value: string | null): string | null {
  return value === null ? null : new Date(value).toISOString();
}

export function listAnnouncements(db: Database.Database): Announcement[] {
  return db
    .prepare<[], AnnouncementRow>('SELECT * FROM announcements ORDER BY id DESC')
    .all()
    .map(mapRow);
}

export function getAnnouncement(db: Database.Database, id: number): Announcement | null {
  const row = db
    .prepare<[number], AnnouncementRow>('SELECT * FROM announcements WHERE id = ?')
    .get(id);
  return row ? mapRow(row) : null;
}

export function createAnnouncement(
  db: Database.Database,
  input: AnnouncementInput,
  createdBy: number | null,
): Announcement {
  const now = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO announcements
        (severity, title, body, starts_at, ends_at, dismissible, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.severity,
      input.title,
      input.body,
      iso(input.startsAt),
      iso(input.endsAt),
      input.dismissible ? 1 : 0,
      createdBy,
      now,
      now,
    );
  const created = getAnnouncement(db, Number(info.lastInsertRowid));
  if (!created) throw new Error('Announcement vanished right after insert');
  return created;
}

export function updateAnnouncement(
  db: Database.Database,
  id: number,
  input: AnnouncementInput,
): Announcement | null {
  const info = db
    .prepare(
      `UPDATE announcements
         SET severity = ?, title = ?, body = ?, starts_at = ?, ends_at = ?, dismissible = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(
      input.severity,
      input.title,
      input.body,
      iso(input.startsAt),
      iso(input.endsAt),
      input.dismissible ? 1 : 0,
      new Date().toISOString(),
      id,
    );
  return info.changes === 0 ? null : getAnnouncement(db, id);
}

export function deleteAnnouncement(db: Database.Database, id: number): boolean {
  return db.prepare('DELETE FROM announcements WHERE id = ?').run(id).changes > 0;
}

export function dismissAnnouncement(db: Database.Database, userId: number, announcementId: number): void {
  db.prepare(
    'INSERT OR IGNORE INTO announcement_dismissals (user_id, announcement_id, created_at) VALUES (?, ?, ?)',
  ).run(userId, announcementId, new Date().toISOString());
}

export function listDismissedAnnouncementIds(db: Database.Database, userId: number): Set<number> {
  return new Set(
    db
      .prepare<[number], { announcement_id: number }>(
        'SELECT announcement_id FROM announcement_dismissals WHERE user_id = ?',
      )
      .all(userId)
      .map((r) => r.announcement_id),
  );
}
