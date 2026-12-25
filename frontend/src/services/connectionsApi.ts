import {
  ConnectionsResponseSchema,
  ConnectionTestResponseSchema,
  type ConnectionItem,
  type ConnectionTestResponse,
} from '@homelobby/shared';
import { ApiError } from './api';
import { requestJson } from './trackseerrApi';
import { mutationHeaders } from './http';

export async function fetchConnections(fetchImpl: typeof fetch = fetch): Promise<ConnectionItem[]> {
  const data = await requestJson('/api/admin/connections', { method: 'GET' }, fetchImpl);
  return ConnectionsResponseSchema.parse(data).connections;
}

export const TEST_RATE_LIMITED_MESSAGE = 'Too many tests. Wait a minute and try again.';

/** Checks typed values against the server's probe. The values are sent once and never stored. */
export async function testConnection(
  slug: string,
  values: Readonly<Record<string, string>>,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ConnectionTestResponse> {
  try {
    const data = await requestJson(
      `/api/admin/connections/${encodeURIComponent(slug)}/test`,
      {
        method: 'POST',
        headers: mutationHeaders(csrfToken),
        body: JSON.stringify({ values }),
      },
      fetchImpl,
    );
    return ConnectionTestResponseSchema.parse(data);
  } catch (err: unknown) {
    if (err instanceof ApiError && err.status === 429) {
      throw new ApiError(TEST_RATE_LIMITED_MESSAGE, 429, err.code);
    }
    throw err;
  }
}
