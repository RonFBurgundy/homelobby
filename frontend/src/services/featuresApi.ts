import {
  AdminFeaturesResponseSchema,
  FeatureAccessListResponseSchema,
  type AdminFeatureItem,
  type FeatureAccessUser,
  type SetFeatureAccessRequest,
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

/** Lists all users and their denied feature IDs for admin per-user access management. */
export async function fetchFeatureAccess(
  fetchImpl: typeof fetch = fetch,
): Promise<FeatureAccessUser[]> {
  const data = await requestJson('/api/admin/feature-access', { method: 'GET' }, fetchImpl);
  return FeatureAccessListResponseSchema.parse(data).users;
}

/** Replaces the denied feature IDs for one user. Resolves to the server's full, updated user list. */
export async function setFeatureAccess(
  plexUserId: string,
  deniedFeatureIds: readonly string[],
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<FeatureAccessUser[]> {
  const body: SetFeatureAccessRequest = { deniedFeatureIds: [...deniedFeatureIds] };
  const data = await requestJson(
    `/api/admin/feature-access/${encodeURIComponent(plexUserId)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify(body),
    },
    fetchImpl,
  );
  return FeatureAccessListResponseSchema.parse(data).users;
}
