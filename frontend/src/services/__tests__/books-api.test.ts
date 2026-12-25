import { describe, expect, it, vi } from 'vitest';
import type {
  BooksListResponse,
  EreaderDevice,
  EreaderSettingsResponse,
  SendBookToEreaderResponse,
} from '@homelobby/shared';
import {
  createEreaderDevice,
  deleteEreaderDevice,
  fetchBooks,
  fetchEreaderSettings,
  getBookCoverUrl,
  getBookDownloadUrl,
  sendBookToEreader,
  withBookCoverSize,
} from '../index';

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('books API client', () => {
  it('fetchBooks passes feed, query, and offset params and parses BooksListResponse', async () => {
    const sample: BooksListResponse = {
      configured: true,
      feed: 'hot',
      query: 'dune',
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
      hasMore: true,
      nextOffset: 20,
    };

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sample));
    const res = await fetchBooks({ feed: 'hot', query: 'dune', offset: 20 }, mockFetch);

    expect(res).toEqual(sample);
    expect(mockFetch).toHaveBeenCalledWith('/api/books?feed=hot&q=dune&offset=20', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('builds cover and download URLs cleanly', () => {
    expect(getBookCoverUrl(42)).toBe('/api/books/42/cover');
    expect(getBookCoverUrl(42, 'full')).toBe('/api/books/42/cover');
    expect(getBookCoverUrl(42, 'thumb')).toBe('/api/books/42/cover?size=thumb');
    expect(withBookCoverSize('/api/books/42/cover', 'thumb')).toBe('/api/books/42/cover?size=thumb');
    expect(withBookCoverSize('/api/books/42/cover?size=thumb', 'full')).toBe('/api/books/42/cover');
    expect(withBookCoverSize('/api/requests/books/cover?path=abc', 'thumb')).toBe(
      '/api/requests/books/cover?path=abc',
    );
    expect(withBookCoverSize(null, 'thumb')).toBeNull();
    expect(getBookDownloadUrl(42, 'epub')).toBe('/api/books/42/download/epub');
  });

  it('fetchEreaderSettings calls GET /api/books/ereaders and parses EreaderSettingsResponse', async () => {
    const sample: EreaderSettingsResponse = {
      smtpConfigured: true,
      devices: [
        {
          id: 1,
          label: 'My Kindle',
          email: 'reader@kindle.com',
          isDefault: true,
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
    };

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sample));
    const res = await fetchEreaderSettings(mockFetch);

    expect(res).toEqual(sample);
    expect(mockFetch).toHaveBeenCalledWith('/api/books/ereaders', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('createEreaderDevice sends CSRF header and parses created device', async () => {
    const device: EreaderDevice = {
      id: 7,
      label: 'Kobo Clara',
      email: 'kobo@example.com',
      isDefault: true,
      createdAt: '2026-01-02T00:00:00Z',
    };

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse({ device }, 201));
    const res = await createEreaderDevice(
      { label: 'Kobo Clara', email: 'kobo@example.com', isDefault: true },
      'csrf-token-123',
      mockFetch,
    );

    expect(res).toEqual(device);
    expect(mockFetch).toHaveBeenCalledWith('/api/books/ereaders', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'csrf-token-123',
      },
      body: JSON.stringify({ label: 'Kobo Clara', email: 'kobo@example.com', isDefault: true }),
    });
  });

  it('deleteEreaderDevice sends DELETE with CSRF header', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse({ ok: true }));
    await deleteEreaderDevice(7, 'csrf-token-123', mockFetch);

    expect(mockFetch).toHaveBeenCalledWith('/api/books/ereaders/7', {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: {
        'X-CSRF-Token': 'csrf-token-123',
      },
    });
  });

  it('sendBookToEreader posts payload with CSRF header and parses response', async () => {
    const sample: SendBookToEreaderResponse = {
      ok: true,
      sentTo: 'reader@kindle.com',
      deviceLabel: 'My Kindle',
      format: 'epub',
    };

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sample));
    const res = await sendBookToEreader(
      42,
      { format: 'epub', deviceId: 1, title: 'Dune', authors: ['Frank Herbert'] },
      'csrf-token-123',
      mockFetch,
    );

    expect(res).toEqual(sample);
    expect(mockFetch).toHaveBeenCalledWith('/api/books/42/send', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'csrf-token-123',
      },
      body: JSON.stringify({
        format: 'epub',
        deviceId: 1,
        title: 'Dune',
        authors: ['Frank Herbert'],
      }),
    });
  });
});
