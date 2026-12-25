import {
  AdminBookRoutingResponseSchema,
  type AdminBookRoutingResponse,
  type UpdateBookRoutingRequest,
} from '@homelobby/shared';
import { requestJson } from './trackseerrApi';
import { mutationHeaders } from './http';

/** Current book & audiobook fulfilment routing settings and configured backends. */
export async function fetchAdminBookRouting(
  fetchImpl: typeof fetch = fetch,
): Promise<AdminBookRoutingResponse> {
  const data = await requestJson('/api/admin/book-routing', { method: 'GET' }, fetchImpl);
  return AdminBookRoutingResponseSchema.parse(data);
}

/** Updates book/audiobook fulfilment routing and/or fallback toggle. Resolves to updated server state. */
export async function updateAdminBookRouting(
  patch: UpdateBookRoutingRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AdminBookRoutingResponse> {
  const data = await requestJson(
    '/api/admin/book-routing',
    {
      method: 'PUT',
      headers: mutationHeaders(csrfToken),
      body: JSON.stringify(patch),
    },
    fetchImpl,
  );
  return AdminBookRoutingResponseSchema.parse(data);
}
