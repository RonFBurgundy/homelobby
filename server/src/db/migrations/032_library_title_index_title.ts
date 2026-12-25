import type { Migration } from './types.js';

export const migration: Migration = {
  version: 32,
  name: '032_library_title_index_title',
  up: (db) => {
    db.exec(`
      ALTER TABLE library_title_index ADD COLUMN title TEXT;
    `);
  },
};
