import type { Migration } from './types.js';

export const migration: Migration = {
  version: 24,
  name: '024_user_feature_denials',
  up: (db) => {
    db.exec(`
      CREATE TABLE user_feature_denials (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        feature_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, feature_id)
      );
      CREATE INDEX idx_user_feature_denials_user_id ON user_feature_denials(user_id);
    `);
  },
};
