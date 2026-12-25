import type { Migration } from './types.js';

export const migration: Migration = {
  version: 10,
  name: '010_user_preferences',
  up: (db) => {
    db.exec(`
      CREATE TABLE user_preferences (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        prefs_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  },
};
