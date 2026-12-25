import type { Migration } from './types.js';

export const migration: Migration = {
  // 51-54 are reserved by parallel feature branches.
  version: 55,
  name: '055_library_series_lookups',
  up: (db) => {
    db.exec(`
      CREATE TABLE library_series_lookups (
        source_id TEXT NOT NULL,
        external_id TEXT NOT NULL,
        title_key TEXT NOT NULL,
        outcome TEXT NOT NULL,
        series_name TEXT,
        series_position INTEGER,
        looked_up_at TEXT NOT NULL,
        PRIMARY KEY (source_id, external_id)
      );
    `);
  },
};
