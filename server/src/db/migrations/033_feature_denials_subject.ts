import type { Migration } from './types.js';

export const migration: Migration = {
  version: 33,
  name: '033_feature_denials_subject',
  up: (db) => {
    db.exec(`
      CREATE TABLE user_feature_denials_new (
        subject TEXT NOT NULL,
        feature_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (subject, feature_id)
      );
      INSERT INTO user_feature_denials_new (subject, feature_id, created_at, updated_at)
        SELECT 'plex:' || plex_user_id, feature_id, created_at, updated_at FROM user_feature_denials;
      DROP TABLE user_feature_denials;
      ALTER TABLE user_feature_denials_new RENAME TO user_feature_denials;
      CREATE INDEX idx_user_feature_denials_subject ON user_feature_denials(subject);
    `);
  },
};
