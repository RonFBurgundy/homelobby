import type { Migration } from './types.js';

export const migration: Migration = {
  version: 31,
  name: '031_auth_identities',
  foreignKeysOff: true,
  up: (db) => {
    db.exec(`
      CREATE TABLE users_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plex_user_id TEXT UNIQUE,
        username TEXT NOT NULL,
        email TEXT,
        thumb TEXT,
        role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_login_at TEXT,
        auth_provider TEXT NOT NULL DEFAULT 'plex'
      );
      INSERT INTO users_new (id, plex_user_id, username, email, thumb, role, created_at, updated_at, last_login_at)
        SELECT id, plex_user_id, username, email, thumb, role, created_at, updated_at, last_login_at FROM users;
      DROP TABLE users;
      ALTER TABLE users_new RENAME TO users;

      CREATE TABLE user_auth_identities (
        provider TEXT NOT NULL,
        external_id TEXT NOT NULL,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        email TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (provider, external_id)
      );
      CREATE INDEX idx_user_auth_identities_user_id ON user_auth_identities(user_id);
      INSERT INTO user_auth_identities (provider, external_id, user_id, email, created_at, updated_at)
        SELECT 'plex', plex_user_id, id, email, created_at, updated_at FROM users WHERE plex_user_id IS NOT NULL;
    `);
  },
};
