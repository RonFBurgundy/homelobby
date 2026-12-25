import type { Migration } from './types.js';

export const migration: Migration = {
  version: 56,
  name: '056_service_launch_link_visibility',
  up: (db) => {
    db.exec("ALTER TABLE services ADD COLUMN launch_link_visibility TEXT NOT NULL DEFAULT 'auto';");
  },
};
