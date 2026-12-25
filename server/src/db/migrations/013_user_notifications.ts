import type { Migration } from './types.js';

export const migration: Migration = {
  version: 13,
  name: '013_user_notifications',
  up: (db) => {
    db.exec(`
      CREATE TABLE user_notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        source TEXT NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        link TEXT,
        dedupe_key TEXT,
        created_at TEXT NOT NULL,
        read_at TEXT
      );
      CREATE UNIQUE INDEX idx_user_notifications_dedupe
        ON user_notifications(user_id, source, dedupe_key)
        WHERE dedupe_key IS NOT NULL;
      CREATE INDEX idx_user_notifications_user_created
        ON user_notifications(user_id, created_at);
    `);
  },
};
