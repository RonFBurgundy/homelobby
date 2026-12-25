import {
  AudiobookCollectionsResponseSchema,
  BookCollectionsResponseSchema,
  BooksListResponseSchema,
  type AudiobookCollectionsResponse,
  type BookCollectionKind,
  type BookCollectionsResponse,
  type BooksListResponse,
} from '@homelobby/shared';
import { requestJson } from './http';

export interface FetchBookCollectionsOptions {
  readonly fresh?: boolean;
}

export async function fetchBookCollections(
  options?: FetchBookCollectionsOptions | typeof fetch,
  fetchImpl: typeof fetch = fetch,
): Promise<BookCollectionsResponse> {
  const resolvedFetch = typeof options === 'function' ? options : fetchImpl;
  const fresh = typeof options === 'function' ? false : Boolean(options?.fresh);
  const init: RequestInit = fresh
    ? { method: 'GET', headers: { 'Cache-Control': 'no-cache' } }
    : { method: 'GET' };
  const data = await requestJson('/api/books/collections', init, resolvedFetch);
  return BookCollectionsResponseSchema.parse(data);
}

export async function fetchBookCollectionItems(
  kind: BookCollectionKind,
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<BooksListResponse> {
  const url = `/api/books/collections/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`;
  const data = await requestJson(url, { method: 'GET' }, fetchImpl);
  return BooksListResponseSchema.parse(data);
}

export async function fetchAudiobookCollections(
  fetchImpl: typeof fetch = fetch,
): Promise<AudiobookCollectionsResponse> {
  const data = await requestJson('/api/audiobooks/collections', { method: 'GET' }, fetchImpl);
  return AudiobookCollectionsResponseSchema.parse(data);
}
