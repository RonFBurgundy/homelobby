import type { Migration } from './types.js';

export const migration: Migration = {
  version: 37,
  name: '037_book_request_fulfilment',
  up: (db) => {
    db.exec(`
      ALTER TABLE book_requests ADD COLUMN fulfilment_backend TEXT;
      ALTER TABLE book_requests ADD COLUMN fulfilment_ref TEXT;
      CREATE INDEX idx_book_requests_fulfilment ON book_requests(fulfilment_backend, status);
    `);
  },
};
