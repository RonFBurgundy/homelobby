import type { Migration } from './types.js';

export const migration: Migration = {
  version: 8,
  name: '008_user_discover_layout',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS user_discover_layout (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        layout_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  },
};
