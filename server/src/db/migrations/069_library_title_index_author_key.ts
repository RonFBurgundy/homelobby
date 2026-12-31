import type { Migration } from './types.js';

export const migration: Migration = {
  version: 69,
  name: '069_library_title_index_author_key',
  up: (db) => {
    db.exec(`
      ALTER TABLE library_title_index ADD COLUMN author_key TEXT;
    `);
  },
};
