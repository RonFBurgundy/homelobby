import type {
  AuthUser,
  TrackseerrNotificationChannelItem,
  TrackseerrNotificationInboxItem,
  TrackseerrNotificationInboxResponse,
  TrackseerrNotificationPrefItem,
} from '@homelobby/shared';
import { TrackseerrAuthRequiredError } from './errors.js';
import { asStr } from './normalize/common.js';
import type { TrackseerrContext } from './transport.js';

function normalizeInboxItem(raw: Record<string, unknown>): TrackseerrNotificationInboxItem {
  return {
    id: String(raw['id'] ?? ''),
    event: String(raw['event'] ?? ''),
    title: String(raw['title'] ?? ''),
    message: String(raw['message'] ?? ''),
    link: asStr(raw['link']),
    createdAt: String(raw['created_at'] ?? raw['createdAt'] ?? ''),
    readAt: asStr(raw['read_at'] ?? raw['readAt']),
  };
}

function normalizeNotificationPref(raw: Record<string, unknown>): TrackseerrNotificationPrefItem {
  return {
    event: String(raw['event'] ?? ''),
    inApp: Boolean(raw['in_app'] ?? raw['inApp']),
    external: Boolean(raw['external']),
  };
}

function normalizeNotificationChannel(
  raw: Record<string, unknown>,
): TrackseerrNotificationChannelItem {
  const rawEvents = raw['events'];
  const events = Array.isArray(rawEvents)
    ? rawEvents.filter((item): item is string => typeof item === 'string')
    : [];
  return {
    id: String(raw['id'] ?? ''),
    name: String(raw['name'] ?? ''),
    type: String(raw['type'] ?? ''),
    enabled: Boolean(raw['enabled']),
    events,
  };
}

export function createTrackseerrNotifications(ctx: TrackseerrContext) {
  async function getNotificationInbox(
    user?: AuthUser,
  ): Promise<TrackseerrNotificationInboxResponse> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return { configured: false, items: [], total: 0, unread: 0 };
    }
    try {
      const payload = await ctx.requestJson<{
        readonly items?: Record<string, unknown>[];
        readonly total?: number;
        readonly unread?: number;
      }>(ctx.resolveUser(user), '/api/account/notifications/inbox');
      const items = Array.isArray(payload?.items)
        ? payload.items.map(normalizeInboxItem).filter((i) => i.id.length > 0)
        : [];
      return {
        configured: true,
        items,
        total: typeof payload?.total === 'number' ? payload.total : items.length,
        unread:
          typeof payload?.unread === 'number'
            ? payload.unread
            : items.filter((i) => i.readAt === null).length,
      };
    } catch (err) {
      if (err instanceof TrackseerrAuthRequiredError) {
        return { configured: true, requiresUserAuth: true, items: [], total: 0, unread: 0 };
      }
      throw err;
    }
  }

  async function getNotificationUnreadCount(user?: AuthUser): Promise<{
    readonly configured: boolean;
    readonly requiresUserAuth?: boolean;
    readonly unread: number;
  }> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return { configured: false, unread: 0 };
    }
    try {
      const payload = await ctx.requestJson<{ readonly unread?: number; readonly count?: number }>(
        ctx.resolveUser(user),
        '/api/account/notifications/inbox/unread-count',
      );
      const unread =
        typeof payload?.unread === 'number'
          ? payload.unread
          : typeof payload?.count === 'number'
            ? payload.count
            : 0;
      return { configured: true, unread };
    } catch (err) {
      if (err instanceof TrackseerrAuthRequiredError) {
        return { configured: true, requiresUserAuth: true, unread: 0 };
      }
      throw err;
    }
  }

  async function markNotificationRead(
    id: string,
    user?: AuthUser,
  ): Promise<{ readonly ok: true }> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const safeId = ctx.assertSafePathId(id, 'notification ID');
    await ctx.requestJson<unknown>(
      ctx.resolveUser(user),
      `/api/account/notifications/inbox/${encodeURIComponent(safeId)}/read`,
      { method: 'POST' },
    );
    return { ok: true };
  }

  async function markAllNotificationsRead(user?: AuthUser): Promise<{ readonly ok: true }> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    await ctx.requestJson<unknown>(
      ctx.resolveUser(user),
      '/api/account/notifications/inbox/read-all',
      { method: 'POST' },
    );
    return { ok: true };
  }

  async function deleteNotification(id: string, user?: AuthUser): Promise<{ readonly ok: true }> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const safeId = ctx.assertSafePathId(id, 'notification ID');
    await ctx.requestJson<unknown>(
      ctx.resolveUser(user),
      `/api/account/notifications/inbox/${encodeURIComponent(safeId)}`,
      { method: 'DELETE' },
    );
    return { ok: true };
  }

  async function getNotificationPrefs(user?: AuthUser): Promise<{
    readonly configured: boolean;
    readonly requiresUserAuth?: boolean;
    readonly prefs: TrackseerrNotificationPrefItem[];
  }> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return { configured: false, prefs: [] };
    }
    try {
      const payload = await ctx.requestJson<
        | { readonly prefs?: Record<string, unknown>[]; readonly items?: Record<string, unknown>[] }
        | Record<string, unknown>[]
      >(ctx.resolveUser(user), '/api/account/notifications/prefs');
      const rawList = Array.isArray(payload)
        ? payload
        : Array.isArray(payload?.prefs)
          ? payload.prefs
          : Array.isArray(payload?.items)
            ? payload.items
            : [];
      return {
        configured: true,
        prefs: rawList.map(normalizeNotificationPref).filter((p) => p.event.length > 0),
      };
    } catch (err) {
      if (err instanceof TrackseerrAuthRequiredError) {
        return { configured: true, requiresUserAuth: true, prefs: [] };
      }
      throw err;
    }
  }

  async function updateNotificationPrefs(
    prefs: TrackseerrNotificationPrefItem[],
    user?: AuthUser,
  ): Promise<{ readonly ok: true; readonly prefs: TrackseerrNotificationPrefItem[] }> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const body = {
      prefs: prefs.map((p) => ({
        event: p.event,
        in_app: p.inApp,
        external: p.external,
      })),
    };
    const payload = await ctx.requestJson<
      { readonly prefs?: Record<string, unknown>[] } | Record<string, unknown>[]
    >(ctx.resolveUser(user), '/api/account/notifications/prefs', {
      method: 'PUT',
      body,
    });
    const rawList = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.prefs)
        ? payload.prefs
        : null;
    return {
      ok: true,
      prefs: rawList
        ? rawList.map(normalizeNotificationPref).filter((p) => p.event.length > 0)
        : prefs,
    };
  }

  async function listNotificationChannels(user?: AuthUser): Promise<{
    readonly configured: boolean;
    readonly requiresUserAuth?: boolean;
    readonly channels: TrackseerrNotificationChannelItem[];
  }> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return { configured: false, channels: [] };
    }
    try {
      const payload = await ctx.requestJson<
        | {
            readonly channels?: Record<string, unknown>[];
            readonly items?: Record<string, unknown>[];
          }
        | Record<string, unknown>[]
      >(ctx.resolveUser(user), '/api/account/notifications/channels');
      const rawList = Array.isArray(payload)
        ? payload
        : Array.isArray(payload?.channels)
          ? payload.channels
          : Array.isArray(payload?.items)
            ? payload.items
            : [];
      return {
        configured: true,
        channels: rawList.map(normalizeNotificationChannel).filter((c) => c.id.length > 0),
      };
    } catch (err) {
      if (err instanceof TrackseerrAuthRequiredError) {
        return { configured: true, requiresUserAuth: true, channels: [] };
      }
      throw err;
    }
  }

  async function createNotificationChannel(
    payload: {
      readonly name: string;
      readonly type: string;
      readonly config: Record<string, string | boolean | number>;
      readonly events?: string[];
    },
    user?: AuthUser,
  ): Promise<TrackseerrNotificationChannelItem> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const created = await ctx.requestJson<Record<string, unknown>>(
      ctx.resolveUser(user),
      '/api/account/notifications/channels',
      {
        method: 'POST',
        body: payload,
      },
    );
    return normalizeNotificationChannel(created);
  }

  async function deleteNotificationChannel(
    id: string,
    user?: AuthUser,
  ): Promise<{ readonly ok: true }> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const safeId = ctx.assertSafePathId(id, 'channel ID');
    await ctx.requestJson<unknown>(
      ctx.resolveUser(user),
      `/api/account/notifications/channels/${encodeURIComponent(safeId)}`,
      { method: 'DELETE' },
    );
    return { ok: true };
  }

  async function testNotificationChannel(
    payload: {
      readonly type: string;
      readonly config: Record<string, string | boolean | number>;
    },
    user?: AuthUser,
  ): Promise<{ readonly ok: boolean; readonly message?: string }> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const result = await ctx.requestJson<{ readonly ok?: boolean; readonly message?: string }>(
      ctx.resolveUser(user),
      '/api/account/notifications/channels/test',
      {
        method: 'POST',
        body: payload,
      },
    );
    return {
      ok: result?.ok !== false,
      ...(typeof result?.message === 'string' ? { message: result.message } : {}),
    };
  }

  return {
    getNotificationInbox,
    getNotificationUnreadCount,
    markNotificationRead,
    markAllNotificationsRead,
    deleteNotification,
    getNotificationPrefs,
    updateNotificationPrefs,
    listNotificationChannels,
    createNotificationChannel,
    deleteNotificationChannel,
    testNotificationChannel,
  };
}
