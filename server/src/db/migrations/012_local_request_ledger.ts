import type { Migration } from './types.js';

export const migration: Migration = {
  version: 12,
  name: '012_local_request_ledger',
  up: (db) => {
    db.exec(`
      CREATE TABLE local_request_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        integration TEXT NOT NULL,
        kind TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_local_request_ledger_window
        ON local_request_ledger(user_id, integration, kind, created_at);
    `);
  },
};
