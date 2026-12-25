import type { Migration } from './types.js';

export const migration: Migration = {
  version: 36,
  name: '036_announcements',
  up: (db) => {
    db.exec(`
      CREATE TABLE announcements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
        title TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        starts_at TEXT,
        ends_at TEXT,
        dismissible INTEGER NOT NULL DEFAULT 1,
        created_by INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE announcement_dismissals (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        announcement_id INTEGER NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, announcement_id)
      );
    `);
  },
};
