import type { Migration } from './types.js';

export const migration: Migration = {
  version: 23,
  name: '023_app_settings',
  up: (db) => {
    db.exec(`
      CREATE TABLE app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  },
};
