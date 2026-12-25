import {
  AdminOidcConfigSchema,
  OidcDiscoveryTestResponseSchema,
  type AdminOidcConfig,
  type OidcDiscoveryTestResponse,
  type UpdateOidcConfig,
} from '@homelobby/shared';
import { requestJson } from './trackseerrApi';
import { mutationHeaders } from './http';

export async function fetchOidcConfig(fetchImpl: typeof fetch = fetch): Promise<AdminOidcConfig> {
  const data = await requestJson('/api/admin/auth-providers/oidc', { method: 'GET' }, fetchImpl);
  return AdminOidcConfigSchema.parse(data);
}

export async function updateOidcConfig(
  patch: UpdateOidcConfig,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AdminOidcConfig> {
  const data = await requestJson(
    '/api/admin/auth-providers/oidc',
    {
      method: 'PUT',
      headers: mutationHeaders(csrfToken),
      body: JSON.stringify(patch),
    },
    fetchImpl,
  );
  return AdminOidcConfigSchema.parse(data);
}

export async function testOidcDiscovery(
  csrfToken: string,
  issuer: string | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<OidcDiscoveryTestResponse> {
  const data = await requestJson(
    '/api/admin/auth-providers/oidc/test',
    {
      method: 'POST',
      headers: mutationHeaders(csrfToken),
      body: JSON.stringify(issuer ? { issuer } : {}),
    },
    fetchImpl,
  );
  return OidcDiscoveryTestResponseSchema.parse(data);
}
