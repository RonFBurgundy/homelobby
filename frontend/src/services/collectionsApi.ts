import {
  AudiobookCollectionsResponseSchema,
  BookCollectionsResponseSchema,
  BooksListResponseSchema,
  type AudiobookCollectionsResponse,
  type BookCollectionKind,
  type BookCollectionsResponse,
  type BooksListResponse,
} from '@homelobby/shared';
import { ApiError } from './api';
import { FEATURE_DISABLED_CODE, FEATURE_DISABLED_MESSAGE, detectFeatureDisabled } from './featureGate';

async function extractErrorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (
      typeof body === 'object' &&
      body !== null &&
      'error' in body &&
      typeof body.error === 'string' &&
      body.error.trim().length > 0
    ) {
      return body.error;
    }
  } catch {
    // Non-JSON or empty error body; fall back to HTTP status.
  }

  return response.statusText.trim().length > 0
    ? `${response.status} ${response.statusText}`
    : `HTTP ${response.status}`;
}

async function requestJson(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch = fetch,
): Promise<unknown> {
  const response = await fetchImpl(url, {
    ...init,
    credentials: 'same-origin',
  });

  if (!response.ok) {
    if (await detectFeatureDisabled(response)) {
      throw new ApiError(FEATURE_DISABLED_MESSAGE, 403, FEATURE_DISABLED_CODE);
    }
    const message = await extractErrorMessage(response);
    throw new ApiError(message, response.status);
  }

  return (await response.json()) as unknown;
}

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
