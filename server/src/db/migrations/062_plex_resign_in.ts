import type { Migration } from './types.js';

// One-time sign-out so Plex users hand over their plex.tv token for watchlist sync.
export const migration: Migration = {
  version: 62,
  name: '062_plex_resign_in',
  up: (db) => {
    db.exec(`
      DELETE FROM sessions
      WHERE user_id IN (
        SELECT id FROM users
        WHERE plex_user_id IS NOT NULL
          AND id NOT IN (SELECT user_id FROM plex_user_tokens)
      );
    `);
  },
};
