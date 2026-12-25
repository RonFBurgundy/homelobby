import type { Migration } from './types.js';

export const migration: Migration = {
  version: 26,
  name: '026_library_genre_index',
  up: (db) => {
    db.exec(`
      CREATE TABLE library_genre_index (
        source_id TEXT NOT NULL,
        format TEXT NOT NULL,
        genre TEXT NOT NULL,
        external_id TEXT NOT NULL,
        title TEXT NOT NULL,
        authors TEXT NOT NULL DEFAULT '[]',
        cover_url TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (source_id, genre, external_id)
      );
      CREATE INDEX idx_library_genre_index_genre ON library_genre_index (genre);
    `);
  },
};
