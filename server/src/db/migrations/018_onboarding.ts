import type { Migration } from './types.js';

export const migration: Migration = {
  version: 18,
  name: '018_onboarding',
  up: (db) => {
    db.exec(`
      CREATE TABLE service_onboarding (
        template_id TEXT PRIMARY KEY,
        enabled INTEGER NULL CHECK (enabled IN (0, 1)),
        title_override TEXT NULL,
        body_override TEXT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE user_onboarding_dismissals (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        template_id TEXT NOT NULL,
        dismissed_at TEXT NOT NULL,
        PRIMARY KEY (user_id, template_id)
      );
    `);
  },
};
