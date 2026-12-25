import type { Migration } from './types.js';

export const migration: Migration = {
  version: 17,
  name: '017_watcher_identity_hardening',
  up: (db) => {
    db.exec(`
      ALTER TABLE external_identities
        ADD COLUMN source TEXT NOT NULL DEFAULT 'linker'
        CHECK (source IN ('linker','signin','fallback'));
      ALTER TABLE request_status_snapshots
        ADD COLUMN transition_seq INTEGER NOT NULL DEFAULT 0;
    `);
  },
};
