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

export async function fetchBookCollections(
  fetchImpl: typeof fetch = fetch,
): Promise<BookCollectionsResponse> {
  const data = await requestJson('/api/books/collections', { method: 'GET' }, fetchImpl);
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
