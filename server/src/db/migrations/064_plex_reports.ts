import type { Migration } from './types.js';

export const migration: Migration = {
  version: 64,
  name: '064_plex_reports',
  up: (db) => {
    db.exec(`
      CREATE TABLE plex_reports (
        report_id TEXT PRIMARY KEY,
        rating_key TEXT,
        message TEXT NOT NULL DEFAULT '',
        reporter_plex_id TEXT,
        reporter_username TEXT,
        reported_at TEXT NOT NULL,
        title TEXT NOT NULL,
        subtitle TEXT,
        media_type TEXT CHECK (media_type IN ('movie','tv')),
        tmdb_id INTEGER,
        poster_url TEXT,
        item_missing INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
        resolved_at TEXT,
        resolved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        first_seen_at TEXT NOT NULL
      );
      CREATE INDEX idx_plex_reports_status ON plex_reports (status, reported_at DESC);
      CREATE INDEX idx_plex_reports_reporter ON plex_reports (reporter_plex_id);
    `);
  },
};
