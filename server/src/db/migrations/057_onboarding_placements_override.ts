import type { Migration } from './types.js';

export const migration: Migration = {
  version: 57,
  name: '057_onboarding_placements_override',
  up: (db) => {
    db.exec('ALTER TABLE service_onboarding ADD COLUMN placements_override TEXT NULL;');
  },
};
