import { CollectionGapsResponseSchema, type CollectionGapsResponse } from '@homelobby/shared';
import { requestJson } from './trackseerrApi';
import { mutationHeaders } from './http';

/** The series with volumes missing, for the signed-in user's formats. Read-only, served from a cache. */
export async function fetchCollectionGaps(
  fetchImpl: typeof fetch = fetch,
): Promise<CollectionGapsResponse> {
  const data = await requestJson('/api/library/series-gaps', { method: 'GET' }, fetchImpl);
  return CollectionGapsResponseSchema.parse(data);
}

/** Admin: asks the sources to rebuild; the answer arrives through later `fetchCollectionGaps` calls. */
export async function refreshCollectionGaps(
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestJson(
    '/api/library/series-gaps/refresh',
    { method: 'POST', headers: mutationHeaders(csrfToken, false) },
    fetchImpl,
  );
}
