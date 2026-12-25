import type { Migration } from './types.js';

export const migration: Migration = {
  version: 44,
  name: '044_library_external_refs',
  up: (db) => {
    db.exec(`
      CREATE TABLE library_external_refs (
        source_id TEXT NOT NULL,
        external_id TEXT NOT NULL,
        scheme TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY (source_id, external_id, scheme, value)
      );
      CREATE INDEX idx_library_external_refs_lookup ON library_external_refs (scheme, value);
    `);
  },
};
