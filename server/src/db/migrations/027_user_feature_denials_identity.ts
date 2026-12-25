import type { Migration } from './types.js';

export const migration: Migration = {
  version: 27,
  name: '027_user_feature_denials_identity',
  up: (db) => {
    db.exec(`
      CREATE TABLE user_feature_denials_new (
        plex_user_id TEXT NOT NULL,
        feature_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (plex_user_id, feature_id)
      );
      INSERT INTO user_feature_denials_new (plex_user_id, feature_id, created_at, updated_at)
        SELECT u.plex_user_id, d.feature_id, d.created_at, d.updated_at
        FROM user_feature_denials d JOIN users u ON u.id = d.user_id;
      DROP TABLE user_feature_denials;
      ALTER TABLE user_feature_denials_new RENAME TO user_feature_denials;
      CREATE INDEX idx_user_feature_denials_plex_user_id ON user_feature_denials(plex_user_id);
    `);
  },
};
