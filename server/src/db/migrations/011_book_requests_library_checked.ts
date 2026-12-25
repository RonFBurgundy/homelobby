import type { Migration } from './types.js';

export const migration: Migration = {
  version: 11,
  name: '011_book_requests_library_checked',
  up: (db) => {
    db.exec('ALTER TABLE book_requests ADD COLUMN library_checked_at TEXT;');
  },
};
