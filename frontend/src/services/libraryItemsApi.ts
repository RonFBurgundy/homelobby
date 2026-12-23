import { LibraryItemResponseSchema, type LibraryItemResponse } from '@homelobby/shared';
import { ApiError } from './api';
import { requestJson } from './trackseerrApi';

/**
 * Fetches one library item by its source and external id. Returns null when the item no longer
 * exists (404) or the user is denied that library (403); every other failure is thrown.
 */
export async function fetchLibraryItem(
  sourceId: string,
  externalId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<LibraryItemResponse | null> {
  try {
    const data = await requestJson(
      `/api/library/items/${encodeURIComponent(sourceId)}/${encodeURIComponent(externalId)}`,
      { method: 'GET' },
      fetchImpl,
    );
    return LibraryItemResponseSchema.parse(data);
  } catch (err: unknown) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 403)) {
      return null;
    }
    throw err;
  }
}
