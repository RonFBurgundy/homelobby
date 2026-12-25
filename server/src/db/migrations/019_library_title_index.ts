import type { Migration } from './types.js';

export const migration: Migration = {
  version: 19,
  name: '019_library_title_index',
  up: (db) => {
    db.exec(`
      CREATE TABLE library_title_index (
        source_id TEXT NOT NULL,
        format TEXT NOT NULL,
        external_id TEXT NOT NULL,
        norm_title TEXT NOT NULL,
        norm_author TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (source_id, external_id)
      );
      CREATE INDEX idx_library_title_index_norm_title ON library_title_index (norm_title);
      CREATE TABLE library_index_state (
        source_id TEXT PRIMARY KEY,
        format TEXT NOT NULL,
        indexed_at TEXT NOT NULL,
        item_count INTEGER NOT NULL
      );
    `);
  },
};
