import type { Migration } from './types.js';

export const migration: Migration = {
  version: 2,
  name: '002_services',
  up: (db) => {
    db.exec(`
      CREATE TABLE services (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL,
        launch_url TEXT NOT NULL,
        health_probe_url TEXT,
        icon TEXT NOT NULL DEFAULT 'globe',
        visibility TEXT NOT NULL DEFAULT 'all_users' CHECK (visibility IN ('all_users', 'admin_only', 'allowlist')),
        allowed_plex_user_ids TEXT NOT NULL DEFAULT '[]',
        sort_order INTEGER NOT NULL DEFAULT 100,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX idx_services_enabled_sort ON services(enabled, sort_order, id);
    `);
  },
};
