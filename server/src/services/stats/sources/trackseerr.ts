import type { AuthUser, UserStat } from '@homelobby/shared';
import type { MusicRequestProvider } from '../../../providers/types.js';
import { startOfMonthMs } from '../format.js';
import type { UserStatProvider } from '../types.js';

const PAGE_SIZE = 50;
/** Hard bound on upstream calls per refresh (1000 listens); beyond it the value shows as "N+". */
export const MAX_LISTEN_PAGES = 20;

export function createTrackseerrStatProvider(deps: {
  readonly trackseerr: MusicRequestProvider;
  readonly now?: () => Date;
}): UserStatProvider {
  const now = deps.now ?? (() => new Date());
  return {
    id: 'trackseerr',
    serviceSlug: 'trackseerr',
    featureIds: ['music'],
    isConfigured: () => deps.trackseerr.isConfigured,
    async getStats(user: AuthUser): Promise<UserStat[]> {
      const monthStart = startOfMonthMs(now());
      let count = 0;
      let truncated = false;
      // TrackSeerr has no count endpoint; the listens feed is newest first and scoped upstream to
      // the calling user, so page until a whole page predates this month.
      for (let page = 0; page < MAX_LISTEN_PAGES; page += 1) {
        const res = await deps.trackseerr.listListens(user, {
          limit: PAGE_SIZE,
          offset: page * PAGE_SIZE,
        });
        if (!res.configured || res.items.length === 0) break;
        let inMonth = 0;
        for (const item of res.items) {
          const playedMs = Date.parse(item.playedAt);
          if (!Number.isNaN(playedMs) && playedMs >= monthStart) inMonth += 1;
        }
        count += inMonth;
        if (inMonth === 0 || !res.hasMore) break;
        if (page === MAX_LISTEN_PAGES - 1) truncated = true;
      }
      if (count === 0) return [];
      return [
        {
          id: 'listens-month',
          label: 'Listens',
          value: truncated ? `${count}+` : String(count),
          hint: 'This month',
          serviceSlug: 'trackseerr',
        },
      ];
    },
  };
}
