import type { AuthUser } from '@homelobby/shared';
import type { StatsProvider } from '../../../providers/types.js';
import type { TasteSource, WatchedTitle } from '../types.js';

/** Taste from the viewer's own Tautulli watch history (Plex-linked accounts only). */
export function createTautulliTasteSource(deps: {
  readonly stats: StatsProvider;
  readonly configured: boolean;
}): TasteSource {
  return {
    id: 'tautulli',
    isConfigured: () => deps.configured,
    async recentTitles(user: AuthUser, limit: number): Promise<WatchedTitle[]> {
      // The Tautulli user is always the session user's Plex id; no Plex link means no request at all.
      if (user.plexUserId === null) return [];
      return deps.stats.recentWatchedTmdb(user, limit);
    },
  };
}
