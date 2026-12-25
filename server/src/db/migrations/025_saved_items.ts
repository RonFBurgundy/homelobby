import type { Migration } from './types.js';

export const migration: Migration = {
  version: 25,
  name: '025_saved_items',
  up: (db) => {
    db.exec(`
      CREATE TABLE saved_items (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        item_id TEXT NOT NULL,
        title TEXT NOT NULL,
        authors TEXT NOT NULL DEFAULT '[]',
        cover_url TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, kind, item_id)
      );
      CREATE INDEX idx_saved_items_user_created ON saved_items(user_id, created_at DESC);
    `);
  },
};
