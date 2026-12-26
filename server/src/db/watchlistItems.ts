import type Database from 'better-sqlite3';
import { z } from 'zod';
import { MediaRequestTypeSchema, type MediaRequestType } from '@homelobby/shared';
import type { WatchlistEntry } from '../services/watchlist/types.js';
import { warnCorruptValue } from './corruptData.js';

interface WatchlistItemRow {
  readonly media_type: unknown;
  readonly tmdb_id: unknown;
  readonly title: unknown;
  readonly added_at: unknown;
}

const WatchlistRowSchema = z.object({
  mediaType: MediaRequestTypeSchema,
  tmdbId: z.number().int().positive(),
  title: z.string().nullable(),
  addedAt: z.string().min(1),
});

function mapWatchlistRow(row: WatchlistItemRow): WatchlistEntry | null {
  const rowId = `${String(row.media_type)}:${String(row.tmdb_id)}`;
  const parsed = WatchlistRowSchema.safeParse({
    mediaType: row.media_type,
    tmdbId: row.tmdb_id,
    title: row.title,
    addedAt: row.added_at,
  });
  if (!parsed.success) {
    warnCorruptValue('watchlist_items', 'row', rowId, 'schema_mismatch');
    return null;
  }
  return parsed.data;
}

export function listWatchlistItems(db: Database.Database, userId: number): WatchlistEntry[] {
  const rows = db
    .prepare<[number], WatchlistItemRow>(
      `
      SELECT media_type, tmdb_id, title, added_at
      FROM watchlist_items
      WHERE user_id = ?
      ORDER BY added_at DESC, tmdb_id DESC
      `,
    )
    .all(userId);

  const items: WatchlistEntry[] = [];
  for (const row of rows) {
    const mapped = mapWatchlistRow(row);
    if (mapped) {
      items.push(mapped);
    }
  }
  return items;
}

export interface AddWatchlistItemInput {
  readonly mediaType: MediaRequestType;
  readonly tmdbId: number;
  readonly title?: string | null;
  readonly addedAt: string;
}

export function addWatchlistItem(
  db: Database.Database,
  userId: number,
  input: AddWatchlistItemInput,
): void {
  db.prepare<[number, MediaRequestType, number, string | null, string]>(
    `
    INSERT INTO watchlist_items (user_id, media_type, tmdb_id, title, added_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, media_type, tmdb_id) DO NOTHING
    `,
  ).run(userId, input.mediaType, input.tmdbId, input.title ?? null, input.addedAt);
}

export function removeWatchlistItem(
  db: Database.Database,
  userId: number,
  mediaType: MediaRequestType,
  tmdbId: number,
): boolean {
  const result = db
    .prepare<[number, MediaRequestType, number]>(
      'DELETE FROM watchlist_items WHERE user_id = ? AND media_type = ? AND tmdb_id = ?',
    )
    .run(userId, mediaType, tmdbId);
  return result.changes > 0;
}

export function hasWatchlistImport(
  db: Database.Database,
  userId: number,
  sourceId: string,
): boolean {
  const row = db
    .prepare<[number, string], { readonly found: number }>(
      'SELECT 1 AS found FROM watchlist_imports WHERE user_id = ? AND source_id = ?',
    )
    .get(userId, sourceId);
  return row !== undefined;
}

export function recordWatchlistImport(
  db: Database.Database,
  userId: number,
  sourceId: string,
  count: number,
  at: string,
): void {
  db.prepare<[number, string, string, number]>(
    `
    INSERT INTO watchlist_imports (user_id, source_id, imported_at, item_count)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, source_id) DO NOTHING
    `,
  ).run(userId, sourceId, at, count);
}
