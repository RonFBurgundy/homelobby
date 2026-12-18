import { FEATURE_IDS, type TrackseerrNotificationInboxItem } from '@homelobby/shared';
import {
  deleteTrackseerrNotification,
  fetchTrackseerrNotificationInbox,
  fetchTrackseerrUnreadCount,
  markAllTrackseerrNotificationsRead,
  markTrackseerrNotificationRead,
} from '../../services';
import { makeItemKey } from '../helpers';
import type { InboxAdapter, UnifiedInboxItem } from '../types';

export const TRACKSEERR_ADAPTER_ID = 'trackseerr';

export function toUnifiedTrackseerrItem(item: TrackseerrNotificationInboxItem): UnifiedInboxItem {
  return {
    key: makeItemKey(TRACKSEERR_ADAPTER_ID, item.id),
    adapterId: TRACKSEERR_ADAPTER_ID,
    itemId: item.id,
    sourceLabel: 'TrackSeerr',
    title: item.title,
    body: item.message,
    link: item.link,
    createdAt: item.createdAt,
    read: item.readAt !== null,
  };
}

/**
 * Wraps the TrackSeerr inbox. When TrackSeerr is not configured (or needs a per-user
 * gateway login) the server says so and the adapter contributes nothing.
 */
export function createTrackseerrAdapter(getCsrfToken: () => string | null): InboxAdapter {
  const csrf = (): string => {
    const token = getCsrfToken();
    if (!token) throw new Error('Not authenticated');
    return token;
  };
  return {
    id: TRACKSEERR_ADAPTER_ID,
    label: 'TrackSeerr',
    requiresAnyFeature: [FEATURE_IDS.music],
    async fetchItems() {
      const res = await fetchTrackseerrNotificationInbox();
      if (!res.configured || res.requiresUserAuth === true) return [];
      return res.items.map(toUnifiedTrackseerrItem);
    },
    async fetchUnread() {
      const res = await fetchTrackseerrUnreadCount();
      if (!res.configured || res.requiresUserAuth === true) return 0;
      return res.unread;
    },
    async markRead(itemId) {
      await markTrackseerrNotificationRead(itemId, csrf());
    },
    async markAllRead() {
      await markAllTrackseerrNotificationsRead(csrf());
    },
    async remove(itemId) {
      await deleteTrackseerrNotification(itemId, csrf());
    },
  };
}
