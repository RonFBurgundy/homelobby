import type { Migration } from './types.js';

export const migration: Migration = {
  version: 59,
  name: '059_watchlist_items',
  up: (db) => {
    db.exec(`
      CREATE TABLE watchlist_items (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        media_type TEXT NOT NULL CHECK (media_type IN ('movie','tv')),
        tmdb_id INTEGER NOT NULL CHECK (tmdb_id > 0),
        title TEXT,
        added_at TEXT NOT NULL,
        PRIMARY KEY (user_id, media_type, tmdb_id)
      );
      CREATE INDEX idx_watchlist_items_user_added ON watchlist_items (user_id, added_at DESC);
    `);
  },
};
