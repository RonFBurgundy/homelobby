import type { Migration } from './types.js';

export const migration: Migration = {
  version: 20,
  name: '020_book_request_available_notified',
  up: (db) => {
    db.exec(`
      ALTER TABLE book_requests ADD COLUMN available_notified_at TEXT NULL;
      UPDATE book_requests SET available_notified_at = updated_at WHERE status = 'available';
    `);
  },
};
