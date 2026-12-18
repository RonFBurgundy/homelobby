import {
  AdminFeaturesResponseSchema,
  type AdminFeatureItem,
  type UpdateFeatureRequest,
} from '@homelobby/shared';
import { requestJson } from './trackseerrApi';

/** Every feature with whether it is set up (`configured`) and switched on (`enabled`). */
export async function fetchAdminFeatures(
  fetchImpl: typeof fetch = fetch,
): Promise<AdminFeatureItem[]> {
  const data = await requestJson('/api/admin/features', { method: 'GET' }, fetchImpl);
  return AdminFeaturesResponseSchema.parse(data).features;
}

/** Switches one feature on or off. Resolves to the server's full, updated list. */
export async function updateFeature(
  id: string,
  enabled: boolean,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AdminFeatureItem[]> {
  const body: UpdateFeatureRequest = { enabled };
  const data = await requestJson(
    `/api/admin/features/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify(body),
    },
    fetchImpl,
  );
  return AdminFeaturesResponseSchema.parse(data).features;
}
