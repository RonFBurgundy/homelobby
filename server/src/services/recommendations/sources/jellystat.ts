import type { AuthUser } from '@homelobby/shared';
import type { JellyfinClient } from '../../../providers/jellyfin.js';
import type { JellystatClient } from '../../../providers/jellystat.js';
import type { RecommendationLogger, TasteSource, WatchedTitle } from '../types.js';

const LOOKUP_CHUNK = 50;
/** Read past `limit` plays: some shows or movies carry no TMDb id and are skipped. */
const OVERFETCH_FACTOR = 2;

/**
 * Taste from a Jellyfin viewer's own Jellystat history. Jellystat rows carry Jellyfin item ids, so
 * each id is resolved to its TMDb id through the Jellyfin library (API key), the same way the
 * library index reads provider ids.
 */
export function createJellystatTasteSource(deps: {
  readonly jellystat: Pick<JellystatClient, 'isConfigured' | 'recentWatchedItems'>;
  readonly jellyfin: Pick<JellyfinClient, 'isConfigured' | 'hasApiKey' | 'listItemsByIds'>;
  readonly logger?: RecommendationLogger;
}): TasteSource {
  return {
    id: 'jellystat',
    isConfigured: () => deps.jellystat.isConfigured() && deps.jellyfin.isConfigured() && deps.jellyfin.hasApiKey(),
    async recentTitles(user: AuthUser, limit: number): Promise<WatchedTitle[]> {
      const watched = await deps.jellystat.recentWatchedItems(user, Math.max(1, limit) * OVERFETCH_FACTOR);
      if (watched.length === 0) return [];
      const tmdbById = new Map<string, number>();
      for (let i = 0; i < watched.length; i += LOOKUP_CHUNK) {
        const chunk = watched.slice(i, i + LOOKUP_CHUNK).map((w) => w.itemId);
        for (const item of await deps.jellyfin.listItemsByIds(chunk)) {
          const tmdb = Number.parseInt(item.providerIds.tmdb ?? '', 10);
          if (Number.isSafeInteger(tmdb) && tmdb > 0) tmdbById.set(item.id, tmdb);
        }
      }
      const seen = new Set<string>();
      const titles: WatchedTitle[] = [];
      for (const entry of watched) {
        const tmdbId = tmdbById.get(entry.itemId);
        if (tmdbId === undefined) continue;
        const key = `${entry.mediaType}:${tmdbId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        titles.push({ mediaType: entry.mediaType, tmdbId, title: entry.title, watchedAt: entry.watchedAt });
        if (titles.length >= limit) break;
      }
      if (titles.length === 0) {
        deps.logger?.warn({ looked: watched.length }, 'No Jellystat plays resolved to a TMDb id');
      }
      return titles;
    },
  };
}
