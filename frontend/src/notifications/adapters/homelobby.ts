import type { LocalNotificationItem } from '@homelobby/shared';
import {
  deleteLocalNotification,
  fetchLocalNotificationInbox,
  fetchLocalNotificationUnreadCount,
  markAllLocalNotificationsRead,
  markLocalNotificationRead,
} from '../../services';
import { makeItemKey } from '../helpers';
import type { InboxAdapter, UnifiedInboxItem } from '../types';

export const HOMELOBBY_ADAPTER_ID = 'homelobby';

export function toUnifiedLocalItem(item: LocalNotificationItem): UnifiedInboxItem {
  const itemId = String(item.id);
  return {
    key: makeItemKey(HOMELOBBY_ADAPTER_ID, itemId),
    adapterId: HOMELOBBY_ADAPTER_ID,
    itemId,
    sourceLabel: item.sourceLabel,
    title: item.title,
    body: item.body,
    link: item.link,
    createdAt: item.createdAt,
    read: item.readAt !== null,
  };
}

export function createHomelobbyAdapter(getCsrfToken: () => string | null): InboxAdapter {
  const csrf = (): string => {
    const token = getCsrfToken();
    if (!token) throw new Error('Not authenticated');
    return token;
  };
  return {
    id: HOMELOBBY_ADAPTER_ID,
    label: 'Home Lobby',
    async fetchItems() {
      const res = await fetchLocalNotificationInbox();
      return res.items.map(toUnifiedLocalItem);
    },
    async fetchUnread() {
      return (await fetchLocalNotificationUnreadCount()).unread;
    },
    async markRead(itemId) {
      await markLocalNotificationRead(Number(itemId), csrf());
    },
    async markAllRead() {
      await markAllLocalNotificationsRead(csrf());
    },
    async remove(itemId) {
      await deleteLocalNotification(Number(itemId), csrf());
    },
  };
}
