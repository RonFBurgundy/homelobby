import type { Migration } from './types.js';

export const migration: Migration = {
  version: 14,
  name: '014_external_identities',
  up: (db) => {
    db.exec(`
      CREATE TABLE external_identities (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        integration TEXT NOT NULL,
        external_id TEXT NOT NULL,
        username TEXT,
        email TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE (integration, external_id),
        UNIQUE (user_id, integration)
      );
      CREATE INDEX idx_external_identities_username
        ON external_identities(integration, lower(username));
      CREATE INDEX idx_external_identities_email
        ON external_identities(integration, lower(email));
    `);
  },
};
