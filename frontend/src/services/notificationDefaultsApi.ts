import {
  AdminNotificationDefaultsSchema,
  type AdminNotificationDefaults,
  type UpdateNotificationDefault,
} from '@homelobby/shared';
import { requestJson } from './trackseerrApi';
import { mutationHeaders } from './http';

/** Every notification source with its email default and whether email can be sent at all. */
export async function fetchNotificationDefaults(
  fetchImpl: typeof fetch = fetch,
): Promise<AdminNotificationDefaults> {
  const data = await requestJson('/api/admin/notifications/defaults', { method: 'GET' }, fetchImpl);
  return AdminNotificationDefaultsSchema.parse(data);
}

/** Sets one source's email default; `null` goes back to the built-in one. Resolves to the full, updated list. */
export async function updateNotificationDefault(
  source: string,
  email: boolean | null,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AdminNotificationDefaults> {
  const body: UpdateNotificationDefault = { email };
  const data = await requestJson(
    `/api/admin/notifications/defaults/${encodeURIComponent(source)}`,
    {
      method: 'PUT',
      headers: mutationHeaders(csrfToken),
      body: JSON.stringify(body),
    },
    fetchImpl,
  );
  return AdminNotificationDefaultsSchema.parse(data);
}
