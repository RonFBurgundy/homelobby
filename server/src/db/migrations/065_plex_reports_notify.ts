import type { Migration } from './types.js';

export const migration: Migration = {
  version: 65,
  name: '065_plex_reports_notify',
  up: (db) => {
    db.exec(`
      ALTER TABLE plex_reports ADD COLUMN reporter_plex_guid TEXT;
      ALTER TABLE plex_reports ADD COLUMN notified INTEGER NOT NULL DEFAULT 1;
    `);
  },
};
