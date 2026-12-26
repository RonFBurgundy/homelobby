import type { Migration } from './types.js';

export const migration: Migration = {
  version: 58,
  name: '058_media_issues_kinds',
  up: (db) => {
    db.exec(`
      CREATE TABLE media_issues_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        domain TEXT NOT NULL CHECK (domain IN ('book', 'audiobook', 'comic', 'podcast', 'music_library_item')),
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

      INSERT INTO media_issues_new (
        id, user_id, domain, media_id, title, author, issue_type, message, status, admin_note, created_at, updated_at
      )
      SELECT
        id, user_id, domain, media_id, title, author, issue_type, message, status, admin_note, created_at, updated_at
      FROM media_issues;

      DROP TABLE media_issues;
      ALTER TABLE media_issues_new RENAME TO media_issues;

      CREATE INDEX idx_media_issues_user ON media_issues(user_id, created_at DESC);
      CREATE INDEX idx_media_issues_status ON media_issues(status, created_at DESC);
    `);
  },
};
