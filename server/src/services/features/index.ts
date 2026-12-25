import type Database from 'better-sqlite3';
import { z } from 'zod';
import type { AdminFeatureItem, AuthUser, FeatureItem } from '@homelobby/shared';
import type { AppConfig } from '../../config.js';
import { readSetting, writeSetting } from '../../db/appSettings.js';
import {
  listUserFeatureDenials,
  replaceUserDeniedFeatures,
} from '../../db/featureAccess.js';
import { integrationEnvFor } from '../integrationEnv.js';
import type { ClientRegistry, IntegrationDescriptor } from '../../integrations/types.js';

/** Setting key holding the sorted ids of every feature an admin switched off. */
export const DISABLED_FEATURES_KEY = 'features.disabled';

const DisabledFeaturesSchema = z.array(z.string().min(1).max(40));

/** An app-owned feature that no integration descriptor provides. */
export interface ExtraFeature {
  readonly id: string;
  readonly label?: string;
  readonly description?: string;
  /** Route path prefixes (whole segments) that belong to this feature; see the feature guard. */
  readonly routePrefixes?: readonly string[];
  isConfigured(): boolean;
}

/** Thrown by `setEnabled` for an id no integration or app feature declares. */
export class UnknownFeatureError extends Error {
  readonly featureId: string;
  constructor(featureId: string) {
    super(`Unknown feature: ${featureId}`);
    this.name = 'UnknownFeatureError';
    this.featureId = featureId;
  }
}

export interface FeatureService {
  /** Every declared feature id once, in first-declared order. `available` = configured AND not denied for `user`. */
  list(user?: AuthUser): FeatureItem[];
  /** Same features with their label, description and both halves of availability, for admins. */
  adminList(): AdminFeatureItem[];
  /** Some contribution for this id is configured (ignores switches). */
  isConfigured(id: string): boolean;
  /** An admin has not switched this id off (ignores configuration). */
  isEnabled(id: string): boolean;
  /** Configured and not denied (globally or for `user`). */
  isAvailable(id: string, user?: AuthUser): boolean;
  /** Switch a declared feature on or off for everyone. Throws `UnknownFeatureError`. */
  setEnabled(id: string, enabled: boolean): void;
  /**
   * The single decision point for the route guard: true unless EVERY id in the list is denied
   * (globally switched off, or in the per-user deny-list for a non-admin user).
   * Looks at switches/denials only; unconfigured integrations keep answering as they always did.
   */
  canUse(ids: readonly string[], user?: AuthUser): boolean;
  /**
   * Stricter than `canUse`, for lists a user reads rather than routes a guard protects: true when
   * the list is empty or at least one id is available, meaning configured AND not denied for `user`.
   * `canUse` only asks "is it denied?", so an unconfigured integration still passes it.
   */
  anyAvailable(ids: readonly string[], user?: AuthUser): boolean;
  /** Sorted feature ids currently denied for the given Plex user id. */
  getUserDeniedIds(subject: string): string[];
  /** Replace the full set of denied feature ids for the given Plex user id. */
  setUserDeniedFeatures(subject: string, featureIds: readonly string[]): void;
}

export interface FeatureLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
  debug?(obj: Record<string, unknown>, msg: string): void;
}

export interface CreateFeatureServiceOptions {
  readonly descriptors: readonly IntegrationDescriptor[];
  readonly clients: ClientRegistry;
  readonly config: AppConfig;
  readonly db: Database.Database;
  readonly logger?: FeatureLogger;
  readonly extra?: readonly ExtraFeature[];
  /** Called after a feature switch or per-user feature denial changes. */
  readonly onChange?: () => void;
}

interface FeatureEntry {
  readonly checks: Array<() => boolean>;
  label: string | undefined;
  description: string | undefined;
}

export function createFeatureService(options: CreateFeatureServiceOptions): FeatureService {
  const { descriptors, clients, config, db, logger, extra = [] } = options;

  const order: string[] = [];
  const entries = new Map<string, FeatureEntry>();
  const declare = (
    id: string,
    check: () => boolean,
    label: string | undefined,
    description: string | undefined,
  ): void => {
    const existing = entries.get(id);
    if (existing) {
      existing.checks.push(check);
      existing.label ??= label;
      existing.description ??= description;
      return;
    }
    order.push(id);
    entries.set(id, { checks: [check], label, description });
  };

  for (const descriptor of descriptors) {
    for (const contribution of descriptor.features ?? []) {
      declare(
        contribution.id,
        () => contribution.isConfigured({
            client: clients.get(descriptor),
            config,
            env: integrationEnvFor(descriptor, config),
          }),
        contribution.label,
        contribution.description,
      );
    }
  }
  for (const feature of extra) {
    declare(feature.id, () => feature.isConfigured(), feature.label, feature.description);
  }

  // Loaded once; ids unknown to the registry stay so a removed integration keeps its switch.
  const disabled = new Set<string>(
    readSetting(db, DISABLED_FEATURES_KEY, DisabledFeaturesSchema, (err) => {
      logger?.warn(
        { err: err.message, key: DISABLED_FEATURES_KEY },
        'Stored feature switches are invalid; treating every feature as on',
      );
    }) ?? [],
  );

  const userDenials = listUserFeatureDenials(db);
  let warnedNoSubject = false;
  const isDeniedFor = (id: string, user?: AuthUser): boolean => {
    if (disabled.has(id)) return true;
    if (user && user.role !== 'admin') {
      if (user.subject === null) {
        if (!warnedNoSubject) {
          warnedNoSubject = true;
          logger?.debug?.(
            { userId: user.id, authProvider: user.authProvider },
            'User has no identity subject; per-user feature denials do not apply',
          );
        }
        return false;
      }
      return userDenials.get(user.subject)?.has(id) ?? false;
    }
    return false;
  };

  const isConfigured = (id: string): boolean =>
    (entries.get(id)?.checks ?? []).some((check) => check());
  const isEnabled = (id: string): boolean => !disabled.has(id);
  const isAvailable = (id: string, user?: AuthUser): boolean =>
    isConfigured(id) && !isDeniedFor(id, user);
  const notifyChange = (): void => {
    if (!options.onChange) return;
    try {
      options.onChange();
    } catch (err) {
      logger?.warn(
        { err: err instanceof Error ? err.message : 'Unknown error' },
        'Feature change listener failed',
      );
    }
  };

  return {
    list: (user) => order.map((id) => ({ id, available: isAvailable(id, user) })),
    adminList: () =>
      order.map((id) => {
        const entry = entries.get(id);
        return {
          id,
          label: entry?.label ?? id,
          description: entry?.description ?? '',
          configured: isConfigured(id),
          enabled: isEnabled(id),
        };
      }),
    isConfigured,
    isEnabled,
    isAvailable,
    setEnabled(id, enabled) {
      if (!entries.has(id)) throw new UnknownFeatureError(id);
      const next = new Set(disabled);
      if (enabled) next.delete(id);
      else next.add(id);
      writeSetting(db, DISABLED_FEATURES_KEY, [...next].sort());
      disabled.clear();
      for (const value of next) disabled.add(value);
      notifyChange();
    },
    canUse(ids, user) {
      return ids.length === 0 || ids.some((id) => !isDeniedFor(id, user));
    },
    anyAvailable(ids, user) {
      return ids.length === 0 || ids.some((id) => isAvailable(id, user));
    },
    getUserDeniedIds(subject) {
      return [...(userDenials.get(subject) ?? [])].sort();
    },
    setUserDeniedFeatures(subject, featureIds) {
      replaceUserDeniedFeatures(db, subject, featureIds);
      const next = new Set(featureIds);
      if (next.size === 0) userDenials.delete(subject);
      else userDenials.set(subject, next);
      notifyChange();
    },
  };
}
