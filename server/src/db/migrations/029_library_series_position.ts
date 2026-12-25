import type { Migration } from './types.js';

export const migration: Migration = {
  version: 29,
  name: '029_library_series_position',
  up: (db) => {
    db.exec(`
      ALTER TABLE library_series_index ADD COLUMN series_position INTEGER;
    `);
  },
};
