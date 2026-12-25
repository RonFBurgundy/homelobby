import type { Migration } from './types.js';

export const migration: Migration = {
  version: 6,
  name: '006_book_requests',
  up: (db) => {
    db.exec(`
      CREATE TABLE book_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('ebook', 'audiobook')),
        external_id TEXT,
        title TEXT NOT NULL,
        authors TEXT NOT NULL DEFAULT '[]',
        publish_year INTEGER,
        isbn TEXT,
        cover_url TEXT,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'available', 'rejected')),
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX idx_book_requests_status_created ON book_requests(status, created_at DESC, id DESC);
      CREATE INDEX idx_book_requests_user_created ON book_requests(user_id, created_at DESC, id DESC);
    `);
  },
};
