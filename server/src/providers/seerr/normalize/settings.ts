import type {
  QuotaBucket,
  SeerrDiscoverPrefs,
  SeerrUserNotificationSettings,
} from '@homelobby/shared';
import type { RawSeerrNotificationSettings, RawSeerrQuotaBucket } from '../types.js';
import { toNullableNonNegInt } from './common.js';

export function normalizeNotificationTypes(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const result: Record<string, number> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val === 'number' && Number.isFinite(val)) {
      result[key] = val;
    }
  }
  return result;
}

export function normalizeSeerrNotificationSettings(
  raw: RawSeerrNotificationSettings | null | undefined,
): SeerrUserNotificationSettings {
  const discordIds =
    typeof raw?.discordIds === 'string'
      ? raw.discordIds
      : typeof raw?.discordId === 'string'
        ? raw.discordId
        : null;
  return {
    emailEnabled: Boolean(raw?.emailEnabled),
    discordEnabled: Boolean(raw?.discordEnabled),
    discordIds,
    telegramEnabled: Boolean(raw?.telegramEnabled),
    webPushEnabled: Boolean(raw?.webPushEnabled),
    notificationTypes: normalizeNotificationTypes(raw?.notificationTypes),
  };
}

export function normalizeQuotaBucket(raw: RawSeerrQuotaBucket | null | undefined): QuotaBucket {
  const rawLimit = toNullableNonNegInt(raw?.limit);
  const limit = rawLimit === null || rawLimit === 0 ? null : rawLimit;
  const used = toNullableNonNegInt(raw?.used) ?? 0;
  return {
    limit,
    days: toNullableNonNegInt(raw?.days),
    used,
    remaining: limit === null ? null : (toNullableNonNegInt(raw?.remaining) ?? Math.max(limit - used, 0)),
    restricted: limit !== null && raw?.restricted === true,
  };
}

export function normalizeDiscoverValue(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizeDiscoverPrefs(raw: Record<string, unknown>): SeerrDiscoverPrefs {
  return {
    region: normalizeDiscoverValue(raw['region']),
    originalLanguage: normalizeDiscoverValue(raw['originalLanguage']),
  };
}
