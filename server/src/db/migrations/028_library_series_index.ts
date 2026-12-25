import type { Migration } from './types.js';

export const migration: Migration = {
  version: 28,
  name: '028_library_series_index',
  up: (db) => {
    db.exec(`
      CREATE TABLE library_series_index (
        source_id TEXT NOT NULL,
        external_id TEXT NOT NULL,
        series_name TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (source_id, external_id)
      );
    `);
  },
};
