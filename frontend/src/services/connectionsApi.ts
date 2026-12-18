import { ConnectionsResponseSchema, type ConnectionItem } from '@homelobby/shared';
import { requestJson } from './trackseerrApi';

export async function fetchConnections(fetchImpl: typeof fetch = fetch): Promise<ConnectionItem[]> {
  const data = await requestJson('/api/admin/connections', { method: 'GET' }, fetchImpl);
  return ConnectionsResponseSchema.parse(data).connections;
}
