import type Database from 'better-sqlite3';
import { z } from 'zod';
import type {
  AdminQuotaIntegration,
  AdminQuotaKind,
  ServiceIcon,
  UpdateQuotaRequest,
} from '@homelobby/shared';
import { MAX_QUOTA_DAYS } from '@homelobby/shared';
import { readSetting, writeSetting, deleteSetting } from '../../db/appSettings.js';
import type { AvailabilityGate } from '../features/visibility.js';
import type { QuotaLimits, QuotaLogger, QuotaRegistry } from './types.js';

export const QUOTA_OVERRIDES_KEY = 'quotas.overrides';

interface IntegrationOverride {
  days?: number;
  limits?: Record<string, number | null>;
}
type Overrides = Map<string, IntegrationOverride>;

const StoredSchema = z.record(
  z.string(),
  z.object({
    days: z.number().int().min(1).max(MAX_QUOTA_DAYS).optional(),
    limits: z.record(z.string(), z.number().int().min(0).nullable()).optional(),
  }),
);

export class UnknownQuotaError extends Error {
  readonly integration: string;
  readonly kind: string | undefined;
  constructor(integration: string, kind?: string) {
    super(`Unknown quota: ${integration}${kind === undefined ? '' : `/${kind}`}`);
    this.name = 'UnknownQuotaError';
    this.integration = integration;
    this.kind = kind;
  }
}

export interface QuotaSettingsService extends QuotaLimits {
  adminList(features?: AvailabilityGate): AdminQuotaIntegration[];
  update(integration: string, patch: UpdateQuotaRequest): void;
}

export interface CreateQuotaSettingsOptions {
  readonly registry: QuotaRegistry;
  readonly envLimits: QuotaLimits;
  readonly db: Database.Database;
  readonly logger?: QuotaLogger;
}

function hasOwn(obj: object | undefined, key: string): boolean {
  return obj !== undefined && Object.hasOwn(obj, key);
}

function cloneEntry(entry: IntegrationOverride | undefined): IntegrationOverride {
  return {
    ...(entry?.days === undefined ? {} : { days: entry.days }),
    ...(entry?.limits === undefined ? {} : { limits: { ...entry.limits } }),
  };
}

function toStored(overrides: Overrides): Record<string, IntegrationOverride> {
  // Null-prototype free: keys come from a Map and are written via defineProperty-safe spread.
  return Object.fromEntries(overrides);
}

export function createQuotaSettings(opts: CreateQuotaSettingsOptions): QuotaSettingsService {
  const { registry, envLimits, db, logger } = opts;

  let overrides: Overrides = new Map();
  const stored = readSetting(db, QUOTA_OVERRIDES_KEY, StoredSchema, (err) => {
    logger?.warn({ key: QUOTA_OVERRIDES_KEY, err: err.message }, 'Ignoring unreadable quota overrides');
  });
  if (stored) {
    for (const [integration, entry] of Object.entries(stored)) {
      overrides.set(integration, cloneEntry(entry));
    }
  }

  const limitOverride = (integration: string, kind: string): { value: number | null } | undefined => {
    const limits = overrides.get(integration)?.limits;
    if (limits && hasOwn(limits, kind)) {
      const value = limits[kind];
      return { value: value === undefined ? null : value };
    }
    return undefined;
  };

  const limitFor = (integration: string, kind: string): number | null => {
    const o = limitOverride(integration, kind);
    return o ? o.value : envLimits.limitFor(integration, kind);
  };
  const daysFor = (integration: string): number =>
    overrides.get(integration)?.days ?? envLimits.daysFor(integration);

  return {
    limitFor,
    daysFor,
    adminList(features): AdminQuotaIntegration[] {
      const grouped = new Map<
        string,
        { label: string; icon?: ServiceIcon; kinds: AdminQuotaKind[] }
      >();
      for (const def of registry.list()) {
        if (features && def.featureIds && !features.anyAvailable(def.featureIds)) continue;
        let group = grouped.get(def.integration);
        if (!group) {
          group = { label: def.integrationLabel, kinds: [] };
          grouped.set(def.integration, group);
        }
        if (group.icon === undefined && def.integrationIcon !== undefined) {
          group.icon = def.integrationIcon;
        }
        group.kinds.push({
          kind: def.kind,
          label: def.kindLabel,
          limit: limitFor(def.integration, def.kind),
          fallback: envLimits.limitFor(def.integration, def.kind),
          overridden: limitOverride(def.integration, def.kind) !== undefined,
        });
      }
      return [...grouped.entries()].map(([integration, g]) => ({
        integration,
        label: g.label,
        ...(g.icon === undefined ? {} : { icon: g.icon }),
        days: daysFor(integration),
        fallbackDays: envLimits.daysFor(integration),
        daysOverridden: overrides.get(integration)?.days !== undefined,
        kinds: g.kinds,
      }));
    },
    update(integration, patch): void {
      const registered = registry.list().filter((def) => def.integration === integration);
      if (registered.length === 0) throw new UnknownQuotaError(integration);
      const patchLimits = patch.limits === undefined ? [] : Object.entries(patch.limits);
      for (const [kind] of patchLimits) {
        if (registry.get(integration, kind) === undefined) {
          throw new UnknownQuotaError(integration, kind);
        }
      }

      const entry = cloneEntry(overrides.get(integration));
      if (patch.days !== undefined) {
        if (patch.days.source === 'env') delete entry.days;
        else entry.days = patch.days.value;
      }
      if (patchLimits.length > 0) {
        const limits = new Map<string, number | null>(Object.entries(entry.limits ?? {}));
        for (const [kind, change] of patchLimits) {
          if (change.source === 'env') limits.delete(kind);
          else limits.set(kind, change.value);
        }
        if (limits.size === 0) delete entry.limits;
        else entry.limits = Object.fromEntries(limits);
      }

      const next: Overrides = new Map(overrides);
      if (entry.days === undefined && entry.limits === undefined) next.delete(integration);
      else next.set(integration, entry);

      if (next.size === 0) deleteSetting(db, QUOTA_OVERRIDES_KEY);
      else writeSetting(db, QUOTA_OVERRIDES_KEY, toStored(next));
      overrides = next;
    },
  };
}
