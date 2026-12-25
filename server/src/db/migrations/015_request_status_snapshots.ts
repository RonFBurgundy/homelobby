import type { Migration } from './types.js';

export const migration: Migration = {
  version: 15,
  name: '015_request_status_snapshots',
  up: (db) => {
    db.exec(`
      CREATE TABLE request_status_snapshots (
        source TEXT NOT NULL,
        external_id TEXT NOT NULL,
        user_id INTEGER,
        status TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (source, external_id)
      );
    `);
  },
};
