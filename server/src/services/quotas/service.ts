import type Database from 'better-sqlite3';
import type { AuthUser, QuotaBucket, ServiceIcon } from '@homelobby/shared';
import type {
  LocalQuotaDefinition,
  LocalQuotaIntegrationSummary,
  QuotaCheckResult,
  QuotaLimits,
  QuotaRegistry,
  QuotaService,
} from './types.js';

export interface CreateQuotaServiceOptions {
  readonly registry: QuotaRegistry;
  readonly limits: QuotaLimits;
  readonly db: Database.Database;
  readonly now?: () => Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function createQuotaService(opts: CreateQuotaServiceOptions): QuotaService {
  const now = opts.now ?? ((): Date => new Date());

  const requireDef = (integration: string, kind: string): LocalQuotaDefinition => {
    const def = opts.registry.get(integration, kind);
    if (!def) {
      throw new Error(`Quota not registered: ${integration}/${kind}`);
    }
    return def;
  };

  const bucketFor = (user: AuthUser, def: LocalQuotaDefinition): QuotaBucket => {
    const days = opts.limits.daysFor(def.integration);
    const used = def.countUsed({
      db: opts.db,
      userId: user.id,
      sinceIso: new Date(now().getTime() - days * DAY_MS).toISOString(),
    });
    if (user.role === 'admin') {
      return { limit: null, days, used, remaining: null, restricted: false };
    }
    const limit = opts.limits.limitFor(def.integration, def.kind);
    if (limit === null) {
      return { limit: null, days, used, remaining: null, restricted: false };
    }
    return {
      limit,
      days,
      used,
      remaining: Math.max(0, limit - used),
      restricted: used >= limit,
    };
  };

  return {
    getBucket(user, integration, kind): QuotaBucket {
      return bucketFor(user, requireDef(integration, kind));
    },
    summary(user, features): LocalQuotaIntegrationSummary[] {
      const grouped = new Map<string, { label: string; icon?: ServiceIcon; buckets: LocalQuotaIntegrationSummary['buckets'][number][] }>();
      for (const def of opts.registry.list()) {
        if (features && def.featureIds && !features.anyAvailable(def.featureIds, user)) continue;
        let group = grouped.get(def.integration);
        if (!group) {
          group = { label: def.integrationLabel, buckets: [] };
          grouped.set(def.integration, group);
        }
        if (group.icon === undefined && def.integrationIcon !== undefined) {
          group.icon = def.integrationIcon;
        }
        group.buckets.push({ kind: def.kind, label: def.kindLabel, bucket: bucketFor(user, def) });
      }
      return [...grouped.entries()].map(([integration, g]) => ({
        integration,
        label: g.label,
        ...(g.icon === undefined ? {} : { icon: g.icon }),
        buckets: g.buckets,
      }));
    },
    check(user, integration, kind): QuotaCheckResult {
      const def = requireDef(integration, kind);
      const bucket = bucketFor(user, def);
      if (bucket.limit === null || !bucket.restricted) {
        return { ok: true };
      }
      const noun = def.kind.replace(/_/g, ' ');
      return {
        ok: false,
        message:
          bucket.limit === 0
            ? `${def.kindLabel} requests are currently disabled`
            : `Request limit reached: ${bucket.limit} ${noun} requests per ${bucket.days ?? 0} days`,
      };
    },
  };
}
