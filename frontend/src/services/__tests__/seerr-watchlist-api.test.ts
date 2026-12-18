import { describe, expect, it, vi } from 'vitest';
import type { SeerrWatchlistResponse } from '@homelobby/shared';
import { ApiError } from '../api';
import { fetchSeerrWatchlist } from '../seerrApi';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('fetchSeerrWatchlist', () => {
  it('requests /api/requests/media/watchlist and parses the response', async () => {
    const sample: SeerrWatchlistResponse = {
      configured: true,
      totalResults: 1,
      items: [
        {
          id: 603,
          mediaType: 'movie',
          title: 'The Matrix',
          overview: '',
          releaseDate: '1999-03-31',
          posterUrl: 'https://image.tmdb.org/t/p/w342/matrix.jpg',
          voteAverage: 8.2,
          status: 'available',
        },
      ],
    };
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(sample));
    const result = await fetchSeerrWatchlist(fetchMock);
    expect(result).toEqual(sample);
    expect(fetchMock).toHaveBeenCalledWith('/api/requests/media/watchlist', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('rejects when the payload does not match the schema', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ configured: true }));
    await expect(fetchSeerrWatchlist(fetchMock)).rejects.toThrow();
  });

  it('rejects with ApiError on non-2xx', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ error: 'Unable to reach Seerr' }, 502));
    await expect(fetchSeerrWatchlist(fetchMock)).rejects.toBeInstanceOf(ApiError);
  });
});
