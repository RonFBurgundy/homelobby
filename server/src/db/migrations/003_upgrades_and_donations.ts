import type { Migration } from './types.js';

export const migration: Migration = {
  version: 3,
  name: '003_upgrades_and_donations',
  up: (db) => {
    db.exec(`
      CREATE TABLE upgrade_goals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        target_cents INTEGER NOT NULL CHECK (target_cents > 0),
        current_cents INTEGER NOT NULL DEFAULT 0 CHECK (current_cents >= 0),
        status TEXT NOT NULL DEFAULT 'funding' CHECK (status IN ('planned', 'funding', 'ordered', 'installed')),
        priority INTEGER NOT NULL DEFAULT 100,
        completed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE donation_links (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        label TEXT NOT NULL,
        provider TEXT NOT NULL DEFAULT 'other',
        url TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 100,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX idx_upgrade_goals_priority ON upgrade_goals(priority, id);
      CREATE INDEX idx_donation_links_sort ON donation_links(enabled, sort_order, id);
    `);
  },
};
