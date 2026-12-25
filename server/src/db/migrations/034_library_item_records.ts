import type { Migration } from './types.js';

export const migration: Migration = {
  version: 34,
  name: '034_library_item_records',
  up: (db) => {
    db.exec(`
      CREATE TABLE library_item_records (
        source_id TEXT NOT NULL,
        external_id TEXT NOT NULL,
        format TEXT NOT NULL,
        record TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (source_id, external_id)
      );
    `);
  },
};
