import type { Migration } from './types.js';

export const migration: Migration = {
  version: 30,
  name: '030_onboarding_custom',
  up: (db) => {
    db.exec(`
      ALTER TABLE service_onboarding ADD COLUMN action_label_override TEXT NULL;
      ALTER TABLE service_onboarding ADD COLUMN action_override TEXT NULL;
      ALTER TABLE service_onboarding ADD COLUMN extra_links_override TEXT NULL;
      CREATE TABLE service_onboarding_custom (
        template_id TEXT PRIMARY KEY,
        service_slug TEXT NOT NULL,
        placements TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        action_label TEXT NOT NULL,
        action TEXT NOT NULL,
        extra_links TEXT NOT NULL DEFAULT '[]',
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  },
};
