import type { Migration } from './types.js';

export const migration: Migration = {
  version: 16,
  name: '016_user_webhooks',
  up: (db) => {
    db.exec(`
      CREATE TABLE user_webhooks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        format TEXT NOT NULL CHECK (format IN ('discord','slack','ntfy','json')),
        url TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_status TEXT,
        last_error_at TEXT,
        failure_count INTEGER NOT NULL DEFAULT 0,
        disabled_at TEXT
      );
      CREATE INDEX idx_user_webhooks_user ON user_webhooks(user_id);
    `);
  },
};
