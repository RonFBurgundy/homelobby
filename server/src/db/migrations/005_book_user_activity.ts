import type { Migration } from './types.js';

export const migration: Migration = {
  version: 5,
  name: '005_book_user_activity',
  up: (db) => {
    db.exec(`
      CREATE TABLE book_bookmarks (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        book_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        authors TEXT NOT NULL DEFAULT '[]',
        has_cover INTEGER NOT NULL DEFAULT 0 CHECK (has_cover IN (0, 1)),
        formats TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, book_id)
      );

      CREATE TABLE book_downloads (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        book_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        authors TEXT NOT NULL DEFAULT '[]',
        format TEXT NOT NULL,
        downloaded_at TEXT NOT NULL
      );

      CREATE INDEX idx_book_bookmarks_user_created ON book_bookmarks(user_id, created_at DESC);
      CREATE INDEX idx_book_downloads_user_time ON book_downloads(user_id, downloaded_at DESC, id DESC);
    `);
  },
};
