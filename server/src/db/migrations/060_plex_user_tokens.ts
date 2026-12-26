import type { Migration } from './types.js';

export const migration: Migration = {
  version: 60,
  name: '060_plex_user_tokens',
  up: (db) => {
    db.exec(`
      CREATE TABLE plex_user_tokens (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        plex_user_id TEXT NOT NULL,
        sealed_token TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  },
};
