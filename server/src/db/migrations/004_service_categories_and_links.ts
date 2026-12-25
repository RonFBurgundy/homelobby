import type { Migration } from './types.js';

export const migration: Migration = {
  version: 4,
  name: '004_service_categories_and_links',
  up: (db) => {
    db.exec(`
      ALTER TABLE services ADD COLUMN categories TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE services ADD COLUMN action_label TEXT NOT NULL DEFAULT 'Open';
      ALTER TABLE services ADD COLUMN extra_links TEXT NOT NULL DEFAULT '[]';
      UPDATE services SET categories = json_array(category) WHERE categories = '[]';
    `);
  },
};
