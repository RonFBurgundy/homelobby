import type { Migration } from './types.js';

export const migration: Migration = {
  version: 67,
  name: '067_user_activity_events',
  up: (db) => {
    db.exec(`
      CREATE TABLE user_activity_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        service_slug TEXT NOT NULL,
        media_type TEXT NOT NULL,
        item_id TEXT NOT NULL,
        title TEXT NOT NULL,
        subtitle TEXT,
        detail TEXT,
        occurred_at TEXT NOT NULL
      );
      CREATE INDEX idx_user_activity_events_user_time ON user_activity_events(user_id, occurred_at DESC, id DESC);
      CREATE INDEX idx_user_activity_events_time ON user_activity_events(occurred_at);
    `);
  },
};
