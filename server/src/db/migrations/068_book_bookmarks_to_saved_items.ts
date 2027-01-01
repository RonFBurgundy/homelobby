import { warnCorruptValue } from '../corruptData.js';
import type { Migration } from './types.js';

// The limits of SavedItemSchema: rows over them would be hidden from the Saved list as corrupt.
const MAX_TITLE_LENGTH = 500;
const MAX_AUTHORS = 20;
const MAX_AUTHOR_LENGTH = 200;

interface BookmarkRow {
  readonly user_id: number;
  readonly book_id: number;
  readonly title: string;
  readonly authors: string;
  readonly has_cover: number;
  readonly created_at: string;
}

function clampAuthors(raw: string, rowId: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      warnCorruptValue('book_bookmarks', 'authors', rowId, 'schema_mismatch');
      return [];
    }
    return parsed
      .filter((entry): entry is string => typeof entry === 'string')
      .slice(0, MAX_AUTHORS)
      .map((entry) => entry.slice(0, MAX_AUTHOR_LENGTH));
  } catch (err) {
    warnCorruptValue(
      'book_bookmarks',
      'authors',
      rowId,
      err instanceof Error ? err.name : 'parse_error',
    );
    return [];
  }
}

export const migration: Migration = {
  version: 68,
  name: '068_book_bookmarks_to_saved_items',
  up: (db) => {
    db.transaction(() => {
      const rows = db
        .prepare<[], BookmarkRow>(
          'SELECT user_id, book_id, title, authors, has_cover, created_at FROM book_bookmarks',
        )
        .all();
      const insert = db.prepare<[number, string, string, string, string | null, string]>(
        `INSERT OR IGNORE INTO saved_items (user_id, kind, item_id, title, authors, cover_url, created_at)
         VALUES (?, 'book', ?, ?, ?, ?, ?)`,
      );
      for (const row of rows) {
        const itemId = String(row.book_id);
        insert.run(
          row.user_id,
          itemId,
          row.title.slice(0, MAX_TITLE_LENGTH),
          JSON.stringify(clampAuthors(row.authors, `${row.user_id}:${itemId}`)),
          row.has_cover === 1 ? `/api/books/${itemId}/cover?size=thumb` : null,
          row.created_at,
        );
      }
      db.exec('DELETE FROM book_bookmarks');
    })();
  },
};
