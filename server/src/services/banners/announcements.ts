import type Database from 'better-sqlite3';
import type { Banner } from '@homelobby/shared';
import { listAnnouncements, listDismissedAnnouncementIds } from '../../db/announcements.js';
import type { BannerSource } from './types.js';

export const ANNOUNCEMENT_SOURCE_ID = 'announcement';

export function announcementBannerId(id: number): string {
  return `${ANNOUNCEMENT_SOURCE_ID}:${id}`;
}

/** Parses `announcement:<n>`; null for any other id. */
export function parseAnnouncementBannerId(bannerId: string): number | null {
  const match = /^announcement:(\d+)$/.exec(bannerId);
  if (!match?.[1]) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) ? id : null;
}

/** Admin-posted announcements, minus the ones this viewer dismissed. HomeLobby-owned. */
export function createAnnouncementBannerSource(db: Database.Database): BannerSource {
  return {
    id: ANNOUNCEMENT_SOURCE_ID,
    isConfigured: () => true,
    async list(user): Promise<Banner[]> {
      const dismissed = listDismissedAnnouncementIds(db, user.id);
      return listAnnouncements(db)
        .filter((a) => !dismissed.has(a.id))
        .map((a) => ({
          id: announcementBannerId(a.id),
          sourceId: ANNOUNCEMENT_SOURCE_ID,
          severity: a.severity,
          title: a.title,
          body: a.body,
          startsAt: a.startsAt,
          endsAt: a.endsAt,
          dismissible: a.dismissible,
          persistentDismiss: true,
        }));
    },
  };
}
