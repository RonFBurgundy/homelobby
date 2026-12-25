import {
  SavedItemsResponseSchema,
  type SaveItemRequest,
  type SavedItem,
} from '@homelobby/shared';
import { requestJson } from './trackseerrApi';
import { mutationHeaders } from './http';

export async function fetchSavedItems(
  fetchImpl: typeof fetch = fetch,
): Promise<SavedItem[]> {
  const data = await requestJson('/api/saved', { method: 'GET' }, fetchImpl);
  return SavedItemsResponseSchema.parse(data).items;
}

export async function saveItem(
  request: SaveItemRequest,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SavedItem[]> {
  const data = await requestJson(
    '/api/saved',
    {
      method: 'PUT',
      headers: mutationHeaders(csrfToken),
      body: JSON.stringify(request),
    },
    fetchImpl,
  );
  return SavedItemsResponseSchema.parse(data).items;
}

export async function deleteSavedItem(
  kind: string,
  itemId: string,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SavedItem[]> {
  const data = await requestJson(
    `/api/saved/${encodeURIComponent(kind)}/${encodeURIComponent(itemId)}`,
    {
      method: 'DELETE',
      headers: mutationHeaders(csrfToken, false),
    },
    fetchImpl,
  );
  return SavedItemsResponseSchema.parse(data).items;
}
