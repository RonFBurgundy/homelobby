import type {
  AuthUser,
  SeerrDiscoverPrefs,
  SeerrUserNotificationSettings,
  SeerrUserQuotaSummary,
} from '@homelobby/shared';
import { toNullableNonNegInt } from './normalize/common.js';
import {
  normalizeDiscoverPrefs,
  normalizeQuotaBucket,
  normalizeSeerrNotificationSettings,
} from './normalize/settings.js';
import type { SeerrTransport } from './transport.js';
import type {
  RawSeerrMainSettings,
  RawSeerrNotificationSettings,
  RawSeerrQuotaResponse,
  RawSeerrRequestPage,
} from './types.js';

export interface SeerrAccountDeps {
  resolveSeerrUserId(user: AuthUser): Promise<number | undefined>;
}

export function createSeerrAccount(ctx: SeerrTransport, deps: SeerrAccountDeps) {
  async function getUserQuotaAndNotifications(user: AuthUser): Promise<{
    readonly quota: SeerrUserQuotaSummary | null;
    readonly notifications: SeerrUserNotificationSettings | null;
  }> {
    if (!ctx.isConfigured) {
      return { quota: null, notifications: null };
    }

    const seerrUserId = await deps.resolveSeerrUserId(user);
    if (seerrUserId === undefined) {
      return { quota: null, notifications: null };
    }

    const [mainRes, quotaRes, requestsRes, notifRes] = await Promise.allSettled([
      ctx.requestJson<RawSeerrMainSettings>(`/api/v1/user/${seerrUserId}/settings/main`),
      ctx.requestJson<RawSeerrQuotaResponse>(`/api/v1/user/${seerrUserId}/quota`),
      ctx.requestJson<RawSeerrRequestPage>(`/api/v1/user/${seerrUserId}/requests`, {
        searchParams: { take: '1', skip: '0' },
      }),
      ctx.requestJson<RawSeerrNotificationSettings>(
        `/api/v1/user/${seerrUserId}/settings/notifications`,
      ),
    ]);

    const settled: ReadonlyArray<readonly [string, PromiseSettledResult<unknown>]> = [
      ['settings/main', mainRes],
      ['quota', quotaRes],
      ['requests', requestsRes],
      ['settings/notifications', notifRes],
    ];
    for (const [endpoint, result] of settled) {
      if (result.status === 'rejected') {
        ctx.logWarn(
          {
            seerrUserId,
            endpoint,
            error: result.reason instanceof Error ? result.reason.message : String(result.reason),
          },
          'Seerr user endpoint request failed',
        );
      }
    }

    let requestCount = 0;
    if (requestsRes.status === 'fulfilled') {
      const total = toNullableNonNegInt(requestsRes.value?.pageInfo?.results);
      if (total === null) {
        ctx.logWarn({ seerrUserId }, 'Seerr requests page had no valid pageInfo.results');
      } else {
        requestCount = total;
      }
    }

    const quota: SeerrUserQuotaSummary | null =
      quotaRes.status === 'fulfilled'
        ? {
            seerrUserId,
            email:
              mainRes.status === 'fulfilled' && typeof mainRes.value?.email === 'string'
                ? mainRes.value.email
                : null,
            requestCount,
            movie: normalizeQuotaBucket(quotaRes.value?.movie),
            tv: normalizeQuotaBucket(quotaRes.value?.tv),
          }
        : null;

    const notifications: SeerrUserNotificationSettings | null =
      notifRes.status === 'fulfilled' ? normalizeSeerrNotificationSettings(notifRes.value) : null;

    return { quota, notifications };
  }

  async function updateUserNotifications(
    user: AuthUser,
    patch: Partial<SeerrUserNotificationSettings>,
  ): Promise<SeerrUserNotificationSettings> {
    if (!ctx.isConfigured) {
      throw new Error('Seerr is not configured');
    }

    const seerrUserId = await deps.resolveSeerrUserId(user);
    if (seerrUserId === undefined) {
      throw new Error('Seerr user not found');
    }

    const current = await ctx.requestJson<RawSeerrNotificationSettings>(
      `/api/v1/user/${seerrUserId}/settings/notifications`,
    );
    const currentNormalized = normalizeSeerrNotificationSettings(current);

    const merged: SeerrUserNotificationSettings = {
      emailEnabled: patch.emailEnabled ?? currentNormalized.emailEnabled,
      discordEnabled: patch.discordEnabled ?? currentNormalized.discordEnabled,
      discordIds: patch.discordIds !== undefined ? patch.discordIds : currentNormalized.discordIds,
      telegramEnabled: patch.telegramEnabled ?? currentNormalized.telegramEnabled,
      webPushEnabled: patch.webPushEnabled ?? currentNormalized.webPushEnabled,
      notificationTypes:
        patch.notificationTypes !== undefined
          ? { ...currentNormalized.notificationTypes, ...patch.notificationTypes }
          : currentNormalized.notificationTypes,
    };

    const payload: Record<string, unknown> = {
      ...current,
      emailEnabled: merged.emailEnabled,
      discordEnabled: merged.discordEnabled,
      discordId: merged.discordIds,
      discordIds: merged.discordIds,
      telegramEnabled: merged.telegramEnabled,
      webPushEnabled: merged.webPushEnabled,
      notificationTypes: merged.notificationTypes,
    };

    const updated = await ctx.requestJson<RawSeerrNotificationSettings>(
      `/api/v1/user/${seerrUserId}/settings/notifications`,
      {
        method: 'POST',
        body: payload,
      },
    );

    return updated ? normalizeSeerrNotificationSettings(updated) : merged;
  }

  async function getDiscoverPrefs(user: AuthUser): Promise<SeerrDiscoverPrefs | null> {
    if (!ctx.isConfigured) {
      return null;
    }
    const seerrUserId = await deps.resolveSeerrUserId(user);
    if (seerrUserId === undefined) {
      return null;
    }
    const current = await ctx.requestJson<Record<string, unknown>>(
      `/api/v1/user/${seerrUserId}/settings/main`,
      { asUserId: seerrUserId },
    );
    return normalizeDiscoverPrefs(current);
  }

  async function updateDiscoverPrefs(
    user: AuthUser,
    patch: Partial<SeerrDiscoverPrefs>,
  ): Promise<SeerrDiscoverPrefs | null> {
    if (!ctx.isConfigured) {
      return null;
    }
    const seerrUserId = await deps.resolveSeerrUserId(user);
    if (seerrUserId === undefined) {
      return null;
    }
    const current = await ctx.requestJson<Record<string, unknown>>(
      `/api/v1/user/${seerrUserId}/settings/main`,
      { asUserId: seerrUserId },
    );
    const payload: Record<string, unknown> = { ...current };
    if (patch.region !== undefined) {
      payload['region'] = patch.region?.trim() || '';
    }
    if (patch.originalLanguage !== undefined) {
      payload['originalLanguage'] = patch.originalLanguage?.trim() || '';
    }
    const updated = await ctx.requestJson<Record<string, unknown> | null>(
      `/api/v1/user/${seerrUserId}/settings/main`,
      { method: 'POST', body: payload, asUserId: seerrUserId },
    );
    return normalizeDiscoverPrefs(updated ?? payload);
  }

  return {
    getUserQuotaAndNotifications,
    updateUserNotifications,
    getDiscoverPrefs,
    updateDiscoverPrefs,
  };
}
