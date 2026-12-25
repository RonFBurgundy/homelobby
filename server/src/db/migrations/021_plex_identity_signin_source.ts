import type { Migration } from './types.js';

export const migration: Migration = {
  version: 21,
  name: '021_plex_identity_signin_source',
  up: (db) => {
    // Only Plex sign-in writes `plex` identities, so those rows (backfilled as 'linker' by 017) are sign-in rows.
    db.exec(`UPDATE external_identities SET source = 'signin' WHERE integration = 'plex' AND source = 'linker';`);
  },
};
