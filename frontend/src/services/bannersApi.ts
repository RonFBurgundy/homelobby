import {
  AnnouncementListResponseSchema,
  AnnouncementSchema,
  BannersResponseSchema,
  type Announcement,
  type AnnouncementInput,
  type Banner,
} from '@homelobby/shared';
import { requestJson, requestVoid } from './trackseerrApi';

const jsonHeaders = (csrfToken: string): Record<string, string> => ({
  'Content-Type': 'application/json',
  'X-CSRF-Token': csrfToken,
});

export async function fetchBanners(fetchImpl: typeof fetch = fetch): Promise<Banner[]> {
  const data = await requestJson('/api/banners', { method: 'GET' }, fetchImpl);
  return BannersResponseSchema.parse(data).banners;
}

/** Remembers the dismissal on the server (announcements only). */
export async function dismissBanner(
  bannerId: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/banners/${encodeURIComponent(bannerId)}/dismiss`,
    { method: 'POST', headers: { 'X-CSRF-Token': csrfToken } },
    fetchImpl,
  );
}

export async function fetchAnnouncements(fetchImpl: typeof fetch = fetch): Promise<Announcement[]> {
  const data = await requestJson('/api/admin/announcements', { method: 'GET' }, fetchImpl);
  return AnnouncementListResponseSchema.parse(data).announcements;
}

export async function createAnnouncement(
  input: AnnouncementInput,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Announcement> {
  const data = await requestJson(
    '/api/admin/announcements',
    { method: 'POST', headers: jsonHeaders(csrfToken), body: JSON.stringify(input) },
    fetchImpl,
  );
  return AnnouncementSchema.parse(data);
}

export async function updateAnnouncement(
  id: number,
  input: AnnouncementInput,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Announcement> {
  const data = await requestJson(
    `/api/admin/announcements/${id}`,
    { method: 'PUT', headers: jsonHeaders(csrfToken), body: JSON.stringify(input) },
    fetchImpl,
  );
  return AnnouncementSchema.parse(data);
}

export async function deleteAnnouncement(
  id: number,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/admin/announcements/${id}`,
    { method: 'DELETE', headers: { 'X-CSRF-Token': csrfToken } },
    fetchImpl,
  );
}
