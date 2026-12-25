import {
  AdminQuotasResponseSchema,
  type AdminQuotaIntegration,
  type UpdateQuotaRequest,
} from '@homelobby/shared';
import { requestJson } from './trackseerrApi';
import { mutationHeaders } from './http';

/** Every integration that uses Home Lobby request limits, with the values in force. */
export async function fetchAdminQuotas(
  fetchImpl: typeof fetch = fetch,
): Promise<AdminQuotaIntegration[]> {
  const data = await requestJson('/api/admin/quotas', { method: 'GET' }, fetchImpl);
  return AdminQuotasResponseSchema.parse(data).integrations;
}

/** Changes one integration's limits or window. Resolves to the server's full, updated list. */
export async function updateQuota(
  integration: string,
  patch: UpdateQuotaRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AdminQuotaIntegration[]> {
  const data = await requestJson(
    `/api/admin/quotas/${encodeURIComponent(integration)}`,
    {
      method: 'PUT',
      headers: mutationHeaders(csrfToken),
      body: JSON.stringify(patch),
    },
    fetchImpl,
  );
  return AdminQuotasResponseSchema.parse(data).integrations;
}
