import type { UserPreferences } from '@homelobby/shared';
import type { NotificationSourceDefinition, NotificationSourceRegistry } from './types.js';

const SLUG = /^[a-z][a-z0-9_]{0,63}$/;

export function isNotificationSourceSlug(value: string): boolean {
  return SLUG.test(value);
}

export function createNotificationSourceRegistry(): NotificationSourceRegistry {
  const defs = new Map<string, NotificationSourceDefinition>();
  return {
    register(def): void {
      if (!isNotificationSourceSlug(def.source)) {
        throw new Error(`Invalid notification source slug: "${def.source}"`);
      }
      if (def.label.trim().length === 0) {
        throw new Error(`Notification source "${def.source}" needs a label`);
      }
      if (defs.has(def.source)) {
        throw new Error(`Notification source already registered: ${def.source}`);
      }
      defs.set(def.source, def);
    },
    list(): readonly NotificationSourceDefinition[] {
      return [...defs.values()];
    },
    get(source): NotificationSourceDefinition | undefined {
      return defs.get(source);
    },
  };
}

/** The user's override when set, else the source's default. */
export function resolveEmailPreference(
  prefs: Pick<UserPreferences, 'notificationEmail'>,
  def: NotificationSourceDefinition,
): boolean {
  return prefs.notificationEmail[def.source] ?? def.emailByDefault;
}
