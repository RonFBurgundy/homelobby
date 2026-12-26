import type { Migration } from './types.js';

export const migration: Migration = {
  version: 63,
  name: '063_media_issues_poster',
  up: (db) => {
    db.exec(`ALTER TABLE media_issues ADD COLUMN poster_url TEXT;`);
  },
};
