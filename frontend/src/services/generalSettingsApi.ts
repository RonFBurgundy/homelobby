import {
  AdminGeneralSettingsSchema,
  type AdminGeneralSettings,
  type UpdateGeneralSettings,
} from '@homelobby/shared';
import { requestJson } from './trackseerrApi';
import { mutationHeaders } from './http';

/** The app name and opening page in force, with the built-in name and whether it was overridden. */
export async function fetchGeneralSettings(
  fetchImpl: typeof fetch = fetch,
): Promise<AdminGeneralSettings> {
  const data = await requestJson('/api/admin/general', { method: 'GET' }, fetchImpl);
  return AdminGeneralSettingsSchema.parse(data);
}

/** Changes the named fields only. Resolves to the server's full, updated settings. */
export async function updateGeneralSettings(
  patch: UpdateGeneralSettings,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AdminGeneralSettings> {
  const data = await requestJson(
    '/api/admin/general',
    {
      method: 'PUT',
      headers: mutationHeaders(csrfToken),
      body: JSON.stringify(patch),
    },
    fetchImpl,
  );
  return AdminGeneralSettingsSchema.parse(data);
}
