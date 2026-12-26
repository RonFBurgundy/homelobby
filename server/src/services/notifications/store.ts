import type Database from 'better-sqlite3';
import type { NotificationInput, StoredNotification } from './types.js';

interface NotificationRow {
  readonly id: number;
  readonly user_id: number;
  readonly source: string;
  readonly kind: string;
  readonly title: string;
  readonly body: string;
  readonly link: string | null;
  readonly dedupe_key: string | null;
  readonly created_at: string;
  readonly read_at: string | null;
}

const SELECT_COLUMNS =
  'id, user_id, source, kind, title, body, link, dedupe_key, created_at, read_at';

function mapRow(row: NotificationRow): StoredNotification {
  return {
    id: row.id,
    userId: row.user_id,
    source: row.source,
    kind: row.kind,
    title: row.title,
    body: row.body,
    link: row.link,
    dedupeKey: row.dedupe_key,
    createdAt: row.created_at,
    readAt: row.read_at,
  };
}

/**
 * Inserts a notification. Returns the stored row, or null when the
 * (user, source, dedupeKey) combination already exists.
 */
export function insertNotification(
  db: Database.Database,
  userId: number,
  input: NotificationInput,
): StoredNotification | null {
  const dedupeKey = input.dedupeKey ?? null;
  const result = db
    .prepare<[number, string, string, string, string, string | null, string | null, string]>(
      `INSERT INTO user_notifications
         (user_id, source, kind, title, body, link, dedupe_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO NOTHING`,
    )
    .run(
      userId,
      input.source,
      input.kind,
      input.title,
      input.body,
      input.link ?? null,
      dedupeKey,
      new Date().toISOString(),
    );
  if (result.changes === 0) {
    return null;
  }
  const row = db
    .prepare<[number], NotificationRow>(
      `SELECT ${SELECT_COLUMNS} FROM user_notifications WHERE id = ?`,
    )
    .get(Number(result.lastInsertRowid));
  return row ? mapRow(row) : null;
}

/** Newest first; `before` is an exclusive id cursor. Fetches limit+1 to detect more. */
export function listNotifications(
  db: Database.Database,
  userId: number,
  opts: { readonly limit: number; readonly before?: number },
): { readonly items: StoredNotification[]; readonly hasMore: boolean } {
  const rows =
    opts.before === undefined
      ? db
          .prepare<[number, number], NotificationRow>(
            `SELECT ${SELECT_COLUMNS} FROM user_notifications
             WHERE user_id = ? ORDER BY id DESC LIMIT ?`,
          )
          .all(userId, opts.limit + 1)
      : db
          .prepare<[number, number, number], NotificationRow>(
            `SELECT ${SELECT_COLUMNS} FROM user_notifications
             WHERE user_id = ? AND id < ? ORDER BY id DESC LIMIT ?`,
          )
          .all(userId, opts.before, opts.limit + 1);
  return { items: rows.slice(0, opts.limit).map(mapRow), hasMore: rows.length > opts.limit };
}

export function countUnreadNotifications(db: Database.Database, userId: number): number {
  const row = db
    .prepare<[number], { n: number }>(
      'SELECT COUNT(*) AS n FROM user_notifications WHERE user_id = ? AND read_at IS NULL',
    )
    .get(userId);
  return row?.n ?? 0;
}

/** User-scoped: returns false when the id does not exist or belongs to someone else. */
export function markNotificationRead(
  db: Database.Database,
  userId: number,
  id: number,
): boolean {
  const exists = db
    .prepare<[number, number], { id: number }>(
      'SELECT id FROM user_notifications WHERE id = ? AND user_id = ?',
    )
    .get(id, userId);
  if (!exists) {
    return false;
  }
  db.prepare<[string, number, number]>(
    'UPDATE user_notifications SET read_at = ? WHERE id = ? AND user_id = ? AND read_at IS NULL',
  ).run(new Date().toISOString(), id, userId);
  return true;
}

/** User-scoped: returns false when the id does not exist or belongs to someone else. */
export function deleteNotification(db: Database.Database, userId: number, id: number): boolean {
  return (
    db
      .prepare<[number, number]>('DELETE FROM user_notifications WHERE id = ? AND user_id = ?')
      .run(id, userId).changes > 0
  );
}

export function markAllNotificationsRead(db: Database.Database, userId: number): number {
  return db
    .prepare<[string, number]>(
      'UPDATE user_notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL',
    )
    .run(new Date().toISOString(), userId).changes;
}

export function pruneNotifications(db: Database.Database, olderThanDays = 90): number {
  const cutoff = new Date(Date.now() - olderThanDays * 24 * 60 * 60 * 1000).toISOString();
  return db
    .prepare<[string]>('DELETE FROM user_notifications WHERE created_at < ?')
    .run(cutoff).changes;
}
