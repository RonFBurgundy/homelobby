import { FEATURE_IDS, SeerrAccountDataSchema } from '@homelobby/shared';
import type { MediaRequestProvider } from '../../providers/index.js';
import { SEERR_QUOTA_KEY } from '../../services/quotas/index.js';
import type { AccountDataProvider } from '../../services/accountData/index.js';

/**
 * Seerr's slice of the account summary: the user's request quota and notification settings.
 * The quota call is shared with the quota source through `quotaCtx`, so Seerr is asked once.
 * When the upstream call fails the payload still goes out with both fields null, as before.
 */
export function createSeerrAccountDataProvider(seerr: MediaRequestProvider): AccountDataProvider {
  return {
    id: 'seerr',
    featureIds: [FEATURE_IDS.moviesTv],
    schema: SeerrAccountDataSchema,
    isConfigured: () => seerr.isConfigured,
    async load({ user, quotaCtx, log }) {
      try {
        const { quota, notifications } = await quotaCtx.once(SEERR_QUOTA_KEY, () =>
          seerr.getUserQuotaAndNotifications(user),
        );
        return SeerrAccountDataSchema.parse({ quota, notifications });
      } catch (err) {
        log.warn(
          { integration: 'seerr', err: err instanceof Error ? err.message : 'Unknown error' },
          'Seerr account data unavailable; sending empty data',
        );
        return SeerrAccountDataSchema.parse({ quota: null, notifications: null });
      }
    },
  };
}
