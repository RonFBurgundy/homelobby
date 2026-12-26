import type Database from 'better-sqlite3';
import { z } from 'zod';
import type { AdminNotificationDefault } from '@homelobby/shared';
import { readSetting, writeSetting, deleteSetting } from '../../db/appSettings.js';
import type { AvailabilityGate } from '../features/visibility.js';
import type { NotificationSourceDefinition, NotificationSourceRegistry } from './types.js';

export const NOTIFICATION_EMAIL_DEFAULTS_KEY = 'notifications.emailDefaults';

const StoredSchema = z.record(z.string(), z.boolean());

export interface NotificationDefaultsLogger {
  warn(obj: object, msg?: string): void;
}

export class UnknownNotificationSourceError extends Error {
  readonly source: string;
  constructor(source: string) {
    super(`Unknown notification source: ${source}`);
    this.name = 'UnknownNotificationSourceError';
    this.source = source;
  }
}

export interface NotificationDefaults {
  /** The admin's default when set, else the source's built-in one. */
  emailDefaultFor(def: NotificationSourceDefinition): boolean;
  adminList(features?: AvailabilityGate): AdminNotificationDefault[];
  /** null removes the override. */
  setEmailDefault(source: string, value: boolean | null): void;
}

export interface CreateNotificationDefaultsOptions {
  readonly db: Database.Database;
  readonly sources: NotificationSourceRegistry;
  readonly logger?: NotificationDefaultsLogger;
}

export function createNotificationDefaults(
  opts: CreateNotificationDefaultsOptions,
): NotificationDefaults {
  const { db, sources, logger } = opts;

  let overrides: ReadonlyMap<string, boolean> = new Map();
  const stored = readSetting(db, NOTIFICATION_EMAIL_DEFAULTS_KEY, StoredSchema, (err) => {
    logger?.warn(
      { key: NOTIFICATION_EMAIL_DEFAULTS_KEY, err: err.message },
      'Ignoring unreadable notification defaults',
    );
  });
  if (stored) overrides = new Map(Object.entries(stored));

  const emailDefaultFor = (def: NotificationSourceDefinition): boolean =>
    overrides.get(def.source) ?? def.emailByDefault;

  return {
    emailDefaultFor,
    adminList(features): AdminNotificationDefault[] {
      return sources
        .list()
        .filter((def) => !features || !def.featureIds || features.anyAvailable(def.featureIds))
        .map((def) => ({
          source: def.source,
          label: def.label,
          email: emailDefaultFor(def),
          fallback: def.emailByDefault,
          overridden: overrides.has(def.source),
        }));
    },
    setEmailDefault(source, value): void {
      // Map lookup in the registry, so `__proto__` and `constructor` are plain unknown names.
      if (sources.get(source) === undefined) throw new UnknownNotificationSourceError(source);
      const next = new Map(overrides);
      if (value === null) next.delete(source);
      else next.set(source, value);
      if (next.size === 0) deleteSetting(db, NOTIFICATION_EMAIL_DEFAULTS_KEY);
      else writeSetting(db, NOTIFICATION_EMAIL_DEFAULTS_KEY, Object.fromEntries(next));
      overrides = next;
    },
  };
}
