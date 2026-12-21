import type Database from 'better-sqlite3';
import { z } from 'zod';
import { SavedItemSchema, type SaveItemRequest, type SavedItem } from '@homelobby/shared';
import { warnCorruptValue } from './corruptData.js';

const AuthorsDbSchema = z.array(z.string().max(200)).max(20);

interface SavedItemRow {
  readonly kind: string;
  readonly item_id: string;
  readonly title: string;
  readonly authors: string;
  readonly cover_url: string | null;
  readonly created_at: string;
}

function parseAuthors(raw: string, rowId: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = AuthorsDbSchema.safeParse(parsed);
    if (!result.success) {
      warnCorruptValue('saved_items', 'authors', rowId, 'schema_mismatch');
      return [];
    }
    return result.data;
  } catch (err) {
    warnCorruptValue(
      'saved_items',
      'authors',
      rowId,
      err instanceof Error ? err.name : 'parse_error',
    );
    return [];
  }
}

function mapSavedItem(row: SavedItemRow): SavedItem | null {
  const rowId = `${row.kind}:${row.item_id}`;
  const candidate = {
    kind: row.kind,
    itemId: row.item_id,
    title: row.title,
    authors: parseAuthors(row.authors, rowId),
    coverUrl: row.cover_url,
    savedAt: row.created_at,
  };
  const parsed = SavedItemSchema.safeParse(candidate);
  if (!parsed.success) {
    warnCorruptValue('saved_items', 'row', rowId, 'schema_mismatch');
    return null;
  }
  return parsed.data;
}

export function listSavedItems(db: Database.Database, userId: number): SavedItem[] {
  const rows = db
    .prepare<[number], SavedItemRow>(
      `
      SELECT kind, item_id, title, authors, cover_url, created_at
      FROM saved_items
      WHERE user_id = ?
      ORDER BY created_at DESC, item_id DESC
      `,
    )
    .all(userId);

  const items: SavedItem[] = [];
  for (const row of rows) {
    const mapped = mapSavedItem(row);
    if (mapped) {
      items.push(mapped);
    }
  }
  return items;
}

export function isSaved(
  db: Database.Database,
  userId: number,
  kind: string,
  itemId: string,
): boolean {
  const row = db
    .prepare<[number, string, string], { readonly found: number }>(
      `
      SELECT 1 AS found
      FROM saved_items
      WHERE user_id = ? AND kind = ? AND item_id = ?
      `,
    )
    .get(userId, kind, itemId);
  return row !== undefined;
}

export function upsertSavedItem(
  db: Database.Database,
  userId: number,
  input: SaveItemRequest,
): SavedItem {
  const now = new Date().toISOString();
  const row = db
    .prepare<[number, string, string, string, string, string | null, string], SavedItemRow>(
      `
      INSERT INTO saved_items (
        user_id,
        kind,
        item_id,
        title,
        authors,
        cover_url,
        created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, kind, item_id) DO UPDATE SET
        title = excluded.title,
        authors = excluded.authors,
        cover_url = excluded.cover_url,
        created_at = excluded.created_at
      RETURNING kind, item_id, title, authors, cover_url, created_at
      `,
    )
    .get(
      userId,
      input.kind,
      input.itemId,
      input.title,
      JSON.stringify(input.authors),
      input.coverUrl,
      now,
    );

  const mapped = row ? mapSavedItem(row) : null;
  if (!mapped) {
    throw new Error('Failed to save item');
  }
  return mapped;
}

export function deleteSavedItem(
  db: Database.Database,
  userId: number,
  kind: string,
  itemId: string,
): boolean {
  const result = db
    .prepare<[number, string, string]>(
      'DELETE FROM saved_items WHERE user_id = ? AND kind = ? AND item_id = ?',
    )
    .run(userId, kind, itemId);
  return result.changes > 0;
}
