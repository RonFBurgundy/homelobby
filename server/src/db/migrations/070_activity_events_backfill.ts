import type { Migration } from './types.js';

/**
 * Backfills `user_activity_events` from the watchlist and saved tables, so activity recorded
 * before events existed for them still appears. Safe to run more than once.
 */
export const migration: Migration = {
  version: 70,
  name: '070_activity_events_backfill',
  up: (db) => {
    db.transaction(() => {
      db.exec(`
        INSERT INTO user_activity_events (
          user_id, kind, service_slug, media_type, item_id, title, subtitle, detail, occurred_at
        )
        SELECT w.user_id, 'watchlisted', 'homelobby', w.media_type,
               w.media_type || ':' || w.tmdb_id,
               substr(COALESCE(w.title, 'Untitled'), 1, 240), NULL, NULL, w.added_at
        FROM watchlist_items w
        WHERE NOT EXISTS (
          SELECT 1 FROM user_activity_events e
          WHERE e.user_id = w.user_id
            AND e.kind = 'watchlisted'
            AND e.service_slug = 'homelobby'
            AND e.item_id = w.media_type || ':' || w.tmdb_id
        );

        INSERT INTO user_activity_events (
          user_id, kind, service_slug, media_type, item_id, title, subtitle, detail, occurred_at
        )
        SELECT s.user_id, 'saved', 'homelobby', s.kind,
               s.kind || ':' || s.item_id,
               substr(s.title, 1, 240),
               (
                 SELECT substr(group_concat(a.value, ', '), 1, 240)
                 FROM json_each(CASE WHEN json_valid(s.authors) THEN s.authors ELSE '[]' END) a
                 WHERE a.type = 'text'
               ),
               NULL, s.created_at
        FROM saved_items s
        WHERE NOT EXISTS (
          SELECT 1 FROM user_activity_events e
          WHERE e.user_id = s.user_id
            AND e.kind = 'saved'
            AND e.service_slug = 'homelobby'
            AND e.item_id = s.kind || ':' || s.item_id
        );
      `);
    })();
  },
};
