import {
  LibraryFormatsRequestSchema,
  LibraryFormatsResponseSchema,
  LibraryGenreItemsResponseSchema,
  LibraryGenresResponseSchema,
  type LibraryFormatItem,
  type LibraryFormatsResponse,
  type LibraryGenre,
  type LibraryGenreItem,
} from '@homelobby/shared';
import { requestJson } from './trackseerrApi';

/**
 * Looks up which library formats (ebook, audiobook, ...) hold each title (and author, when
 * known) in the server-side library index; the response's `itemResults` align with `items`. Read-only, so no CSRF token is sent.
 */
export async function fetchLibraryFormats(
  items: ReadonlyArray<LibraryFormatItem>,
  fetchImpl: typeof fetch = fetch,
): Promise<LibraryFormatsResponse> {
  const body = LibraryFormatsRequestSchema.parse({
    items: items.map((item) => ({
      title: item.title,
      ...(item.authors && item.authors.length > 0 ? { authors: [...item.authors] } : {}),
      ...(item.kind ? { kind: item.kind } : {}),
    })),
  });
  const data = await requestJson(
    '/api/library/formats',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    fetchImpl,
  );
  return LibraryFormatsResponseSchema.parse(data);
}

/**
 * Fetches indexed library genres across formats (ebook, audiobook) from the server-side library index.
 */
export async function fetchLibraryGenres(
  fetchImpl: typeof fetch = fetch,
): Promise<LibraryGenre[]> {
  const data = await requestJson('/api/library/genres', { method: 'GET' }, fetchImpl);
  return LibraryGenresResponseSchema.parse(data).genres;
}

/**
 * Fetches denormalised library items belonging to a specific genre from the server-side library index.
 */
export async function fetchLibraryGenreItems(
  genre: string,
  fetchImpl: typeof fetch = fetch,
): Promise<LibraryGenreItem[]> {
  const data = await requestJson(
    `/api/library/genres/${encodeURIComponent(genre)}`,
    { method: 'GET' },
    fetchImpl,
  );
  return LibraryGenreItemsResponseSchema.parse(data).items;
}
