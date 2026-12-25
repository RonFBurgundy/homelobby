import type { Migration } from './types.js';

export const migration: Migration = {
  version: 38,
  name: '038_auth_provider_settings',
  up: (db) => {
    db.exec(`
      CREATE TABLE auth_provider_settings (
        provider_id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 0,
        config TEXT NOT NULL DEFAULT '{}',
        secret TEXT,
        updated_at TEXT NOT NULL
      );
    `);
  },
};
