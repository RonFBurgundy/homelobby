import {
  AdminFeaturesResponseSchema,
  BulkFeatureAccessResponseSchema,
  FeatureAccessListResponseSchema,
  type AdminFeatureItem,
  type BulkFeatureAccessRequest,
  type BulkFeatureAccessResponse,
  type FeatureAccessUser,
  type SetFeatureAccessRequest,
  type UpdateFeatureRequest,
} from '@homelobby/shared';
import { requestJson } from './trackseerrApi';
import { mutationHeaders } from './http';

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
      headers: mutationHeaders(csrfToken),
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
  subject: string,
  deniedFeatureIds: readonly string[],
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<FeatureAccessUser[]> {
  const body: SetFeatureAccessRequest = { deniedFeatureIds: [...deniedFeatureIds] };
  const data = await requestJson(
    `/api/admin/feature-access/${encodeURIComponent(subject)}`,
    {
      method: 'PUT',
      headers: mutationHeaders(csrfToken),
      body: JSON.stringify(body),
    },
    fetchImpl,
  );
  return FeatureAccessListResponseSchema.parse(data).users;
}

/** Allows or denies a single feature across multiple users at once. */
export async function bulkSetFeatureAccess(
  input: BulkFeatureAccessRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<BulkFeatureAccessResponse> {
  const data = await requestJson(
    '/api/admin/feature-access/bulk',
    {
      method: 'PUT',
      headers: mutationHeaders(csrfToken),
      body: JSON.stringify(input),
    },
    fetchImpl,
  );
  return BulkFeatureAccessResponseSchema.parse(data);
}
