import type { AuthUser, UserStat } from '@homelobby/shared';
import { filterVisible, isVisible, type FeatureGate } from '../../features/visibility.js';
import { parseTimestampMs } from '../../requests/time.js';
import type { RequestSourceRegistry } from '../../requests/types.js';
import { startOfMonthMs } from '../format.js';
import type { UserStatLogger, UserStatProvider } from '../types.js';

/** How many of the user's latest requests each source is asked for. */
export const STATS_REQUEST_FETCH_LIMIT = 100;

/**
 * Home Lobby-owned: counts the viewer's own requests across every registered request source, so a
 * new request integration is counted with no change here.
 */
export function createRequestStatsProvider(deps: {
  readonly sources: RequestSourceRegistry;
  readonly logger?: UserStatLogger;
  /** Sources and records of switched-off features are not counted (nor called). */
  readonly features?: FeatureGate;
  readonly now?: () => Date;
}): UserStatProvider {
  const now = deps.now ?? (() => new Date());
  const log: UserStatLogger = deps.logger ?? { warn: () => undefined };
  return {
    id: 'homelobby-requests',
    serviceSlug: 'homelobby',
    isConfigured: () => deps.sources.list().some((s) => s.isConfigured()),
    async getStats(user: AuthUser): Promise<UserStat[]> {
      const sources = filterVisible(deps.features, deps.sources.list(), user).filter((s) => s.isConfigured());
      const results = await Promise.allSettled(
        sources.map((s) =>
          // allUsers is always false: the footer is strictly the caller's own requests, even for admins.
          s.listRecent({ viewer: user, allUsers: false, take: STATS_REQUEST_FETCH_LIMIT, log }),
        ),
      );
      const monthStart = startOfMonthMs(now());
      let total = 0;
      let thisMonth = 0;
      let fulfilled = 0;
      results.forEach((result, index) => {
        if (result.status === 'rejected') {
          log.warn(
            {
              source: sources[index]?.id,
              err: result.reason instanceof Error ? result.reason.message : 'Unknown error',
            },
            'Request source failed for footer stats',
          );
          return;
        }
        const source = sources[index];
        for (const item of result.value) {
          if (source?.itemFeatureIds && !isVisible(deps.features, source.itemFeatureIds(item), user)) continue;
          total += 1;
          if (parseTimestampMs(item.createdAt) >= monthStart) thisMonth += 1;
          if (item.status === 'available') fulfilled += 1;
        }
      });
      if (total === 0) return [];
      return [
        {
          id: 'requests-month',
          label: 'Requests',
          value: String(thisMonth),
          hint: 'This month',
          serviceSlug: 'homelobby',
        },
        {
          id: 'requests-fulfilled',
          label: 'Fulfilled',
          value: String(fulfilled),
          hint: `Of your latest ${total} requests`,
          serviceSlug: 'homelobby',
        },
      ];
    },
  };
}
