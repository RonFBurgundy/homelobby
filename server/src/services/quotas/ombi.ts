import type { QuotaBucket } from '@homelobby/shared';
import type { OmbiClient, OmbiQuota } from '../../providers/ombi.js';
import type { NativeQuotaBucket, NativeQuotaSource } from './native.js';

function toBucket(quota: OmbiQuota): QuotaBucket {
  if (!quota.hasLimit) {
    return { limit: null, days: null, used: 0, remaining: null, restricted: false };
  }
  return {
    limit: quota.limit,
    days: null,
    used: Math.max(0, quota.limit - quota.remaining),
    remaining: quota.remaining,
    restricted: quota.remaining <= 0,
  };
}

/** Wraps the per-user request limits Ombi already enforces. */
export function createOmbiQuotaSource(ombi: OmbiClient): NativeQuotaSource {
  return {
    integration: 'ombi',
    label: 'Movies & TV (Ombi)',
    icon: 'film',
    isConfigured: () => ombi.isConfigured,
    async load(user): Promise<readonly NativeQuotaBucket[] | null> {
      const lookup = await ombi.lookupUser(user);
      if (lookup.kind !== 'linked') return null;
      const [movie, tv] = await Promise.all([
        ombi.remaining(lookup.user.userName, 'movie'),
        ombi.remaining(lookup.user.userName, 'tv'),
      ]);
      return [
        { kind: 'movie', label: 'Movies Quota', bucket: toBucket(movie) },
        { kind: 'tv', label: 'TV Series Quota', bucket: toBucket(tv) },
      ];
    },
  };
}
