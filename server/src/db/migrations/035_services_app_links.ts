import type { Migration } from './types.js';

export const migration: Migration = {
  version: 35,
  name: '035_services_app_links',
  up: (db) => {
    db.exec(`
      ALTER TABLE services ADD COLUMN app_links TEXT NOT NULL DEFAULT '[]';
    `);
  },
};
