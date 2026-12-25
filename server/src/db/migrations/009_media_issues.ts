import type { Migration } from './types.js';

export const migration: Migration = {
  version: 9,
  name: '009_media_issues',
  up: (db) => {
    db.exec(`
      CREATE TABLE media_issues (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        domain TEXT NOT NULL CHECK (domain IN ('book', 'audiobook')),
        media_id TEXT,
        title TEXT NOT NULL,
        author TEXT,
        issue_type TEXT NOT NULL,
        message TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
        admin_note TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX idx_media_issues_user ON media_issues(user_id, created_at DESC);
      CREATE INDEX idx_media_issues_status ON media_issues(status, created_at DESC);
    `);
  },
};
