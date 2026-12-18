import { FEATURE_IDS, TrackseerrAccountDataSchema } from '@homelobby/shared';
import type { MusicRequestProvider } from '../../providers/index.js';
import {
  TrackseerrAccountMissingError,
  TrackseerrAuthRequiredError,
} from '../../providers/trackseerr.js';
import { TRACKSEERR_ACCOUNT_KEY } from '../../services/quotas/index.js';
import type { AccountDataProvider } from '../../services/accountData/index.js';

/**
 * TrackSeerr's slice of the account summary. Three upstream calls run side by side and one
 * failing leaves its fields null without losing the others. "No account yet" and "needs a
 * non-admin gateway user" are told apart: the first leaves `accountLinked` false, the second
 * sets `requiresUserAuth`. The account call is shared with the quota source through `quotaCtx`.
 */
export function createTrackseerrAccountDataProvider(trackseerr: MusicRequestProvider): AccountDataProvider {
  return {
    id: 'trackseerr',
    featureIds: [FEATURE_IDS.music],
    schema: TrackseerrAccountDataSchema,
    isConfigured: () => trackseerr.isConfigured,
    async load({ user, quotaCtx, log }) {
      const [scrobbleResult, locationResult, accountResult] = await Promise.allSettled([
        trackseerr.getScrobbleConfig(user),
        trackseerr.getConcertLocation(user),
        quotaCtx.once(TRACKSEERR_ACCOUNT_KEY, () => trackseerr.getAccount(user)),
      ]);
      const results = [scrobbleResult, locationResult, accountResult];
      const accountMissing = results.some(
        (r) => r.status === 'rejected' && r.reason instanceof TrackseerrAccountMissingError,
      );
      const requiresUserAuth = results.some(
        (r) =>
          r.status === 'rejected' &&
          r.reason instanceof TrackseerrAuthRequiredError &&
          !(r.reason instanceof TrackseerrAccountMissingError),
      );
      for (const result of results) {
        if (result.status === 'rejected' && !(result.reason instanceof TrackseerrAuthRequiredError)) {
          log.warn(
            {
              integration: 'trackseerr',
              err: result.reason instanceof Error ? result.reason.message : 'Unknown error',
            },
            'TrackSeerr account call failed; sending the rest',
          );
        }
      }
      const account =
        accountResult.status === 'fulfilled' ? accountResult.value : { quota: null, autoApprove: null };
      return TrackseerrAccountDataSchema.parse({
        requiresUserAuth,
        accountLinked: !accountMissing,
        username: user.username,
        role: user.role,
        quota: account.quota,
        autoApprove: account.autoApprove,
        scrobbles: scrobbleResult.status === 'fulfilled' ? scrobbleResult.value : null,
        location: locationResult.status === 'fulfilled' ? locationResult.value : null,
      });
    },
  };
}
