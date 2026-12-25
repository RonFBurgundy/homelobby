import { describe, expect, it, vi } from 'vitest';
import { fetchBooks } from '../api';
import { fetchBookCollections } from '../collectionsApi';
import { fetchSeerrHome } from '../seerrApi';
import { fetchRecentRequests } from '../accountApi';

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('upstream cache bypass header (fresh flag)', () => {
  it('fetchBooks sends Cache-Control: no-cache only when fresh is true', async () => {
    const payload = {
      configured: true,
      feed: 'hot',
      query: '',
      books: [],
      hasMore: false,
      nextOffset: null,
    };
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async () => jsonResponse(payload));

    await fetchBooks({ feed: 'hot' }, mockFetch);
    expect(mockFetch).toHaveBeenNthCalledWith(1, '/api/books?feed=hot', {
      method: 'GET',
      credentials: 'same-origin',
    });

    await fetchBooks({ feed: 'hot', fresh: true }, mockFetch);
    expect(mockFetch).toHaveBeenNthCalledWith(2, '/api/books?feed=hot', {
      method: 'GET',
      headers: { 'Cache-Control': 'no-cache' },
      credentials: 'same-origin',
    });
  });

  it('fetchBookCollections sends Cache-Control: no-cache only when fresh is true', async () => {
    const payload = { configured: true, shelves: [], series: [] };
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async () => jsonResponse(payload));

    await fetchBookCollections(mockFetch);
    expect(mockFetch).toHaveBeenNthCalledWith(1, '/api/books/collections', {
      method: 'GET',
      credentials: 'same-origin',
    });

    await fetchBookCollections({ fresh: true }, mockFetch);
    expect(mockFetch).toHaveBeenNthCalledWith(2, '/api/books/collections', {
      method: 'GET',
      headers: { 'Cache-Control': 'no-cache' },
      credentials: 'same-origin',
    });
  });

  it('fetchSeerrHome sends Cache-Control: no-cache only when fresh is true', async () => {
    const payload = { configured: true, rows: [] };
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async () => jsonResponse(payload));

    await fetchSeerrHome(mockFetch);
    expect(mockFetch).toHaveBeenNthCalledWith(1, '/api/requests/media/home', {
      method: 'GET',
      credentials: 'same-origin',
    });

    await fetchSeerrHome({ fresh: true }, mockFetch);
    expect(mockFetch).toHaveBeenNthCalledWith(2, '/api/requests/media/home', {
      method: 'GET',
      headers: { 'Cache-Control': 'no-cache' },
      credentials: 'same-origin',
    });
  });

  it('fetchRecentRequests sends Cache-Control: no-cache only when fresh is true', async () => {
    const payload = { items: [] };
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async () => jsonResponse(payload));

    await fetchRecentRequests({ domain: 'media' }, mockFetch);
    expect(mockFetch).toHaveBeenNthCalledWith(1, '/api/requests/recent?domain=media', {
      method: 'GET',
      credentials: 'same-origin',
    });

    await fetchRecentRequests({ domain: 'media', fresh: true }, mockFetch);
    expect(mockFetch).toHaveBeenNthCalledWith(2, '/api/requests/recent?domain=media', {
      method: 'GET',
      headers: { 'Cache-Control': 'no-cache' },
      credentials: 'same-origin',
    });
  });
});
