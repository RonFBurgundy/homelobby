import type Database from 'better-sqlite3';
import {
  addWatchlistItem,
  listWatchlistItems,
  removeWatchlistItem,
} from '../../db/watchlistItems.js';
import type { WatchlistAdapter } from './types.js';

export function createLocalWatchlistAdapter(
  db: Database.Database,
  now: () => Date = () => new Date(),
): WatchlistAdapter {
  return {
    id: 'local',
    label: 'HomeLobby',
    synced: false,
    isAvailableFor: async () => true,
    list: async (user) => listWatchlistItems(db, user.id),
    add: async (user, input) => {
      addWatchlistItem(db, user.id, {
        mediaType: input.mediaType,
        tmdbId: input.tmdbId,
        title: input.title ?? null,
        addedAt: now().toISOString(),
      });
    },
    remove: async (user, input) => {
      removeWatchlistItem(db, user.id, input.mediaType, input.tmdbId);
    },
  };
}
