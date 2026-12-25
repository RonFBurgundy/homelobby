import type { Migration } from './types.js';

export const migration: Migration = {
  version: 7,
  name: '007_ereader_devices',
  up: (db) => {
    db.exec(`
      CREATE TABLE user_ereader_devices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        email TEXT NOT NULL,
        is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
        created_at TEXT NOT NULL
      );

      CREATE INDEX idx_user_ereader_devices_user ON user_ereader_devices(user_id, is_default DESC, id ASC);
    `);
  },
};
