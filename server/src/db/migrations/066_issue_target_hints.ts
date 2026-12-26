import type { Migration } from './types.js';

export const migration: Migration = {
  version: 66,
  name: '066_issue_target_hints',
  up: (db) => {
    db.exec(`
      CREATE TABLE issue_target_hints (
        provider TEXT NOT NULL,
        issue_id TEXT NOT NULL,
        child_kind TEXT NOT NULL,
        child_id TEXT NOT NULL,
        parent_kind TEXT,
        parent_id TEXT,
        poster_url TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (provider, issue_id)
      );
    `);
  },
};
