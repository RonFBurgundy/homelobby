import type { Migration } from './types.js';

export const migration: Migration = {
  version: 61,
  name: '061_watchlist_imports',
  up: (db) => {
    db.exec(`
      CREATE TABLE watchlist_imports (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        source_id TEXT NOT NULL,
        imported_at TEXT NOT NULL,
        item_count INTEGER NOT NULL,
        PRIMARY KEY (user_id, source_id)
      );
    `);
  },
};
