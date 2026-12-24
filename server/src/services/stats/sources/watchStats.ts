import type { AuthUser, UserStat } from '@homelobby/shared';
import { formatDuration } from '../format.js';
import type { PersonalStatsProvider, UserStatProvider } from '../types.js';

const WINDOW_DAYS = 30;
const WINDOW_MS = WINDOW_DAYS * 24 * 60 * 60 * 1000;

/**
 * The Discover footer's watch stats (plays, watch time, most replayed) for any integration that can
 * answer a user's own `getStatsForUser`; Tautulli and Jellystat are two instances of it.
 */
export function createWatchStatProvider(deps: {
  readonly id: string;
  readonly stats: PersonalStatsProvider;
  readonly configured: boolean;
  readonly now?: () => Date;
}): UserStatProvider {
  const now = deps.now ?? (() => new Date());
  return {
    id: deps.id,
    serviceSlug: deps.id,
    featureIds: ['stats'],
    isConfigured: () => deps.configured,
    async getStats(user: AuthUser): Promise<UserStat[]> {
      // The upstream user is always the session user (same mapping as /api/stats/me).
      const result = await deps.stats.getStatsForUser(user);
      if (!result.configured) return [];
      const bucket = result.watchTime.find((b) => b.queryDays === WINDOW_DAYS);
      if (!bucket || bucket.totalPlays === 0) return [];

      const stats: UserStat[] = [
        {
          id: 'plays-30d',
          label: 'Plays',
          value: String(bucket.totalPlays),
          hint: 'Last 30 days',
          serviceSlug: deps.id,
        },
        {
          id: 'watch-time-30d',
          label: 'Watch time',
          value: formatDuration(bucket.totalTimeSeconds),
          hint: 'Last 30 days',
          serviceSlug: deps.id,
        },
      ];

      // Derived from the recent plays already fetched, so it costs no extra upstream call.
      const cutoff = now().getTime() - WINDOW_MS;
      const counts = new Map<string, number>();
      for (const play of result.recentHistory) {
        const playedMs = Date.parse(play.playedAt);
        if (Number.isNaN(playedMs) || playedMs < cutoff) continue;
        const title = play.fullTitle.length > 0 ? play.fullTitle : play.title;
        if (title.length === 0) continue;
        counts.set(title, (counts.get(title) ?? 0) + 1);
      }
      let top: { title: string; plays: number } | null = null;
      for (const [title, plays] of counts) {
        if (plays >= 2 && (top === null || plays > top.plays)) top = { title, plays };
      }
      if (top) {
        stats.push({
          id: 'most-watched',
          label: 'Most replayed',
          value: top.title.slice(0, 120),
          hint: `${top.plays} recent plays`,
          serviceSlug: deps.id,
        });
      }
      return stats;
    },
  };
}
