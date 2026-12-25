import type { Migration } from './types.js';

export const migration: Migration = {
  // Version 50 is reserved for the first-admin bootstrap; 47-49 belong to parallel feature branches.
  version: 50,
  name: '050_admin_bootstrap',
  up: (db) => {
    db.exec('ALTER TABLE users ADD COLUMN admin_bootstrap INTEGER NOT NULL DEFAULT 0;');
  },
};
