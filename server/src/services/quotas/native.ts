import type { AuthUser, QuotaGroup, QuotaBucket, ServiceIcon } from '@homelobby/shared';
import type { MediaRequestProvider, MusicRequestProvider } from '../../providers/index.js';
import type { QuotaLogger } from './types.js';

export interface NativeQuotaBucket {
  readonly kind: string;
  readonly label: string;
  readonly bucket: QuotaBucket;
  /** Optional line under the bucket, e.g. "Auto-approved". */
  readonly note?: string;
}

/** Per-request memo so sources and the summary route share one upstream call. */
export interface NativeQuotaContext {
  once<T>(key: string, fn: () => Promise<T>): Promise<T>;
}

export function createNativeQuotaContext(): NativeQuotaContext {
  const cache = new Map<string, Promise<unknown>>();
  return {
    once<T>(key: string, fn: () => Promise<T>): Promise<T> {
      const hit = cache.get(key);
      if (hit) {
        return hit as Promise<T>;
      }
      const created = fn();
      cache.set(key, created);
      return created;
    },
  };
}

/**
 * Wraps an integration's own upstream quotas. `load` resolves null when the
 * user has no quota data (unlinked account, upstream says nothing).
 */
export interface NativeQuotaSource {
  /** Slug, [a-z0-9_]+ */
  readonly integration: string;
  readonly label: string;
  /** Heading icon on the account page; omit for the generic one. */
  readonly icon?: ServiceIcon;
  isConfigured(): boolean;
  load(user: AuthUser, ctx?: NativeQuotaContext): Promise<readonly NativeQuotaBucket[] | null>;
}

export interface NativeQuotaRegistry {
  register(source: NativeQuotaSource): void;
  list(): readonly NativeQuotaSource[];
}

const SLUG = /^[a-z0-9_]+$/;

export function createNativeQuotaRegistry(): NativeQuotaRegistry {
  const sources: NativeQuotaSource[] = [];
  return {
    register(source): void {
      if (!SLUG.test(source.integration)) {
        throw new Error(`Native quota integration must be a [a-z0-9_]+ slug: ${source.integration}`);
      }
      if (sources.some((s) => s.integration === source.integration)) {
        throw new Error(`Native quota source already registered: ${source.integration}`);
      }
      sources.push(source);
    },
    list: () => sources,
  };
}

export const SEERR_QUOTA_KEY = 'seerr.quota';
export const TRACKSEERR_ACCOUNT_KEY = 'trackseerr.account';

export function createSeerrQuotaSource(seerr: MediaRequestProvider): NativeQuotaSource {
  return {
    integration: 'seerr',
    label: 'Movies & TV',
    icon: 'film',
    isConfigured: () => seerr.isConfigured,
    async load(user, ctx) {
      const fetchQuota = () => seerr.getUserQuotaAndNotifications(user);
      const { quota } = await (ctx ? ctx.once(SEERR_QUOTA_KEY, fetchQuota) : fetchQuota());
      if (!quota) {
        return null;
      }
      return [
        { kind: 'movie', label: 'Movies Quota', bucket: quota.movie },
        { kind: 'tv', label: 'TV Series Quota', bucket: quota.tv },
      ];
    },
  };
}

function trackseerrBucket(limit: number | null, used: number, days: number): QuotaBucket {
  return {
    limit,
    days,
    used,
    remaining: limit === null ? null : Math.max(0, limit - used),
    restricted: limit !== null && used >= limit,
  };
}

export function createTrackseerrQuotaSource(trackseerr: MusicRequestProvider): NativeQuotaSource {
  return {
    integration: 'trackseerr',
    label: 'Music',
    icon: 'music',
    isConfigured: () => trackseerr.isConfigured,
    async load(user, ctx) {
      const fetchAccount = () => trackseerr.getAccount(user);
      const { quota, autoApprove } = await (ctx
        ? ctx.once(TRACKSEERR_ACCOUNT_KEY, fetchAccount)
        : fetchAccount());
      if (!quota) {
        return null;
      }
      const kinds = [
        { key: 'tracks', label: 'Tracks' },
        { key: 'albums', label: 'Albums' },
        { key: 'discographies', label: 'Discographies' },
      ] as const;
      return kinds.map(({ key, label }) => {
        const approved = autoApprove?.[key];
        return {
          kind: key,
          label,
          bucket: trackseerrBucket(quota[key], quota.used[key], quota.windowDays),
          ...(approved === undefined ? {} : { note: approved ? 'Auto-approved' : 'Needs approval' }),
        };
      });
    },
  };
}

/** Loads every configured source in parallel; a failing source is omitted and logged. */
export async function loadNativeQuotaGroups(
  registry: NativeQuotaRegistry,
  user: AuthUser,
  log: QuotaLogger,
  ctx: NativeQuotaContext = createNativeQuotaContext(),
): Promise<QuotaGroup[]> {
  const sources = registry.list().filter((s) => s.isConfigured());
  const settled = await Promise.allSettled(sources.map((s) => s.load(user, ctx)));
  const groups: QuotaGroup[] = [];
  settled.forEach((result, index) => {
    const source = sources[index];
    if (!source) {
      return;
    }
    if (result.status === 'rejected') {
      log.warn(
        {
          integration: source.integration,
          err: result.reason instanceof Error ? result.reason.message : 'Unknown error',
        },
        'Native quota source failed; omitting group',
      );
      return;
    }
    if (!result.value || result.value.length === 0) {
      return;
    }
    groups.push({
      integration: source.integration,
      label: source.label,
      source: 'native',
      ...(source.icon === undefined ? {} : { icon: source.icon }),
      buckets: result.value.map((b) => ({
        kind: b.kind,
        label: b.label,
        bucket: b.bucket,
        ...(b.note === undefined ? {} : { note: b.note }),
      })),
    });
  });
  return groups;
}
