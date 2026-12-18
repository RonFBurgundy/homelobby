import { describe, expect, it, vi } from 'vitest';
import type {
  AudiobookCollectionsResponse,
  BookCollectionsResponse,
  BooksListResponse,
} from '@homelobby/shared';
import { ApiError } from '../api';
import {
  fetchAudiobookCollections,
  fetchBookCollectionItems,
  fetchBookCollections,
} from '../collectionsApi';

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('collections API client', () => {
  it('fetchBookCollections calls GET /api/books/collections and parses shelves & series', async () => {
    const sample: BookCollectionsResponse = {
      configured: true,
      shelves: [
        { id: '1', kind: 'shelf', name: 'Favorites', itemCount: 12 },
        { id: '2', kind: 'shelf', name: 'Sci-Fi Picks', itemCount: null },
      ],
      series: [{ id: '10', kind: 'series', name: 'Dune Chronicles', itemCount: 6 }],
    };

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sample));
    const res = await fetchBookCollections(mockFetch);

    expect(res).toEqual(sample);
    expect(mockFetch).toHaveBeenCalledWith('/api/books/collections', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('fetchBookCollectionItems calls GET /api/books/collections/shelf/1 and parses BooksListResponse', async () => {
    const sample: BooksListResponse = {
      configured: true,
      feed: 'all',
      query: '',
      books: [
        {
          id: 42,
          title: 'Dune',
          authors: ['Frank Herbert'],
          summary: 'Desert planet Arrakis.',
          published: '1965-08-01T00:00:00Z',
          categories: ['Science Fiction'],
          hasCover: true,
          formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
        },
      ],
      hasMore: false,
      nextOffset: null,
    };

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sample));
    const res = await fetchBookCollectionItems('shelf', '1', mockFetch);

    expect(res).toEqual(sample);
    expect(mockFetch).toHaveBeenCalledWith('/api/books/collections/shelf/1', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('fetchBookCollectionItems URL-encodes series ids', async () => {
    const sample: BooksListResponse = {
      configured: true,
      feed: 'all',
      query: '',
      books: [],
      hasMore: false,
      nextOffset: null,
    };

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sample));
    const res = await fetchBookCollectionItems('series', 'sci-fi/top 10', mockFetch);

    expect(res).toEqual(sample);
    expect(mockFetch).toHaveBeenCalledWith('/api/books/collections/series/sci-fi%2Ftop%2010', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('fetchAudiobookCollections calls GET /api/audiobooks/collections and parses collections & series', async () => {
    const sample: AudiobookCollectionsResponse = {
      configured: true,
      collections: [
        {
          id: 'col-1',
          kind: 'collection',
          name: 'Road Trip Listens',
          description: 'Long-form narrations for highway drives.',
          itemCount: 1,
          items: [
            {
              id: 'ab-1',
              libraryId: 'lib-1',
              title: 'Project Hail Mary',
              subtitle: null,
              authors: ['Andy Weir'],
              narrators: ['Ray Porter'],
              seriesName: null,
              publishedYear: '2021',
              description: 'A lone astronaut wakes up with amnesia.',
              genres: ['Science Fiction'],
              durationSeconds: 58200,
              numChapters: 30,
              addedAt: '2026-01-15T12:00:00Z',
              coverUrl: '/api/audiobooks/ab-1/cover',
              downloadUrl: '/api/audiobooks/ab-1/download',
            },
          ],
        },
      ],
      series: [
        {
          id: 'ser-1',
          kind: 'series',
          name: 'The Expanse',
          description: null,
          itemCount: 0,
          items: [],
        },
      ],
    };

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sample));
    const res = await fetchAudiobookCollections(mockFetch);

    expect(res).toEqual(sample);
    expect(mockFetch).toHaveBeenCalledWith('/api/audiobooks/collections', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('throws ApiError with status and message on non-OK response', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async () =>
      createJsonResponse({ error: 'Upstream Calibre-Web unavailable' }, 502),
    );

    await expect(fetchBookCollections(mockFetch)).rejects.toThrow(ApiError);
    await expect(fetchBookCollections(mockFetch)).rejects.toMatchObject({
      name: 'ApiError',
      status: 502,
      message: 'Upstream Calibre-Web unavailable',
    });
  });
});
