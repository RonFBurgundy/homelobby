import { describe, expect, it, vi } from 'vitest';
import { fetchLibraryItem } from '../libraryItemsApi';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('fetchLibraryItem', () => {
  it('requests the encoded source/id route and parses the item', async () => {
    const fetchImpl = vi.fn(async (_url: string) =>
      jsonResponse(200, {
        format: 'audiobook',
        sourceId: 'audiobookshelf',
        item: {
          id: 'ab 1',
          libraryId: 'l',
          title: 'T',
          subtitle: null,
          authors: [],
          narrators: [],
          seriesName: null,
          publishedYear: null,
          description: null,
          genres: [],
          durationSeconds: null,
          numChapters: null,
          addedAt: null,
          coverUrl: '/c',
          downloadUrl: '/d',
        },
      }),
    );
    const result = await fetchLibraryItem('audiobookshelf', 'ab 1', fetchImpl as unknown as typeof fetch);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/library/items/audiobookshelf/ab%201');
    expect(result?.format).toBe('audiobook');
  });

  it.each([403, 404])('returns null on %i', async (status) => {
    const fetchImpl = vi.fn(async () => jsonResponse(status, { error: 'nope' }));
    expect(await fetchLibraryItem('calibre-web', '1', fetchImpl as unknown as typeof fetch)).toBeNull();
  });

  it('throws other errors', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(500, { error: 'down' }));
    await expect(
      fetchLibraryItem('calibre-web', '1', fetchImpl as unknown as typeof fetch),
    ).rejects.toThrow('down');
  });
});
