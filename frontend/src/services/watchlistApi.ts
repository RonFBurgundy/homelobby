import {
  WatchlistResponseSchema,
  type MediaRequestType,
  type WatchlistMutation,
  type WatchlistResponse,
} from '@homelobby/shared';
import { mutationHeaders, requestJson, requestVoid } from './http';

export async function fetchWatchlist(
  fetchImpl: typeof fetch = fetch,
): Promise<WatchlistResponse> {
  const data = await requestJson('/api/watchlist', { method: 'GET' }, fetchImpl);
  return WatchlistResponseSchema.parse(data);
}

export async function addToWatchlist(
  input: WatchlistMutation,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    '/api/watchlist',
    {
      method: 'POST',
      headers: mutationHeaders(csrfToken),
      body: JSON.stringify(input),
    },
    fetchImpl,
  );
}

export async function removeFromWatchlist(
  mediaType: MediaRequestType,
  tmdbId: number,
  csrfToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await requestVoid(
    `/api/watchlist/${tmdbId}?mediaType=${mediaType}`,
    {
      method: 'DELETE',
      headers: mutationHeaders(csrfToken, false),
    },
    fetchImpl,
  );
}
