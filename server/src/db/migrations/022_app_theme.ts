import type { Migration } from './types.js';

export const migration: Migration = {
  version: 22,
  name: '022_app_theme',
  up: (db) => {
    db.exec(`
      CREATE TABLE app_theme (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        colors_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  },
};
