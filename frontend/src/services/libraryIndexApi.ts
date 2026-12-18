import {
  LibraryFormatsRequestSchema,
  LibraryFormatsResponseSchema,
  type LibraryFormatItem,
  type LibraryFormatsResponse,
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
    items: items.map((item) =>
      item.authors && item.authors.length > 0
        ? { title: item.title, authors: [...item.authors] }
        : { title: item.title },
    ),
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
