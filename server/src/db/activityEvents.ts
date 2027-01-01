import type Database from 'better-sqlite3';
import type { ActivityKind } from '@homelobby/shared';

export const ACTIVITY_EVENT_DEDUPE_MS = 600_000;
export const ACTIVITY_EVENT_RETENTION_DAYS = 400;

const MAX_TEXT_LENGTH = 240;
const RETENTION_DELETE_BATCH = 500;
const MS_PER_DAY = 86_400_000;

export interface ActivityEventRow {
  readonly id: number;
  readonly user_id: number;
  readonly kind: string;
  readonly service_slug: string;
  readonly media_type: string;
  readonly item_id: string;
  readonly title: string;
  readonly subtitle: string | null;
  readonly detail: string | null;
  readonly occurred_at: string;
}

export interface RecordActivityEventInput {
  readonly userId: number;
  readonly kind: ActivityKind;
  readonly serviceSlug: string;
  readonly mediaType: string;
  readonly itemId: string;
  readonly title: string;
  readonly subtitle?: string | null;
  readonly detail?: string | null;
  readonly now?: Date;
}

function clampTitle(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed.slice(0, MAX_TEXT_LENGTH) : 'Untitled';
}

function clampOptionalText(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  return raw.slice(0, MAX_TEXT_LENGTH);
}

export function recordActivityEvent(
  db: Database.Database,
  input: RecordActivityEventInput,
): boolean {
  const now = input.now ?? new Date();
  const occurredAt = now.toISOString();
  const dedupeCutoff = new Date(now.getTime() - ACTIVITY_EVENT_DEDUPE_MS).toISOString();
  const retentionCutoff = new Date(
    now.getTime() - ACTIVITY_EVENT_RETENTION_DAYS * MS_PER_DAY,
  ).toISOString();

  const title = clampTitle(input.title);
  const subtitle = clampOptionalText(input.subtitle);
  const detail = clampOptionalText(input.detail);

  const run = db.transaction((): boolean => {
    const existing = db
      .prepare<[number, string, string, string, string], { readonly id: number }>(
        `SELECT id
         FROM user_activity_events
         WHERE user_id = ?
           AND kind = ?
           AND service_slug = ?
           AND item_id = ?
           AND occurred_at >= ?
         LIMIT 1`,
      )
      .get(input.userId, input.kind, input.serviceSlug, input.itemId, dedupeCutoff);

    if (existing !== undefined) {
      return false;
    }

    db.prepare<
      [number, string, string, string, string, string, string | null, string | null, string]
    >(
      `INSERT INTO user_activity_events (
         user_id, kind, service_slug, media_type, item_id, title, subtitle, detail, occurred_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      input.userId,
      input.kind,
      input.serviceSlug,
      input.mediaType,
      input.itemId,
      title,
      subtitle,
      detail,
      occurredAt,
    );

    db.prepare<[string, number]>(
      `DELETE FROM user_activity_events
       WHERE id IN (
         SELECT id
         FROM user_activity_events
         WHERE occurred_at < ?
         LIMIT ?
       )`,
    ).run(retentionCutoff, RETENTION_DELETE_BATCH);

    return true;
  });

  return run();
}

export function listActivityEventsForUser(
  db: Database.Database,
  userId: number,
  limit: number,
  kinds?: readonly ActivityKind[],
): ActivityEventRow[] {
  const filter = kinds !== undefined && kinds.length > 0 ? kinds : [];
  const kindClause =
    filter.length > 0 ? `AND kind IN (${filter.map(() => '?').join(', ')})` : '';
  return db
    .prepare<Array<number | string>, ActivityEventRow>(
      `SELECT id, user_id, kind, service_slug, media_type, item_id, title, subtitle, detail, occurred_at
       FROM user_activity_events
       WHERE user_id = ? ${kindClause}
       ORDER BY occurred_at DESC, id DESC
       LIMIT ?`,
    )
    .all(userId, ...filter, limit);
}
