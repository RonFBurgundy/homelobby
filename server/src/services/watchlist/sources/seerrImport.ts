import type { AuthUser } from '@homelobby/shared';
import type { MediaRequestProvider } from '../../../providers/types.js';
import type { WatchlistEntry, WatchlistImportSource } from '../types.js';

export function createSeerrWatchlistImportSource(
  seerr: Pick<MediaRequestProvider, 'isConfigured' | 'listWatchlistEntries'>,
): WatchlistImportSource {
  return {
    id: 'seerr',
    isAvailable: () => seerr.isConfigured,
    async listForImport(user: AuthUser): Promise<readonly WatchlistEntry[]> {
      const entries = await seerr.listWatchlistEntries(user);
      return entries.map((entry) => ({
        mediaType: entry.mediaType,
        tmdbId: entry.tmdbId,
        title: entry.title,
        addedAt: null,
      }));
    },
  };
}
