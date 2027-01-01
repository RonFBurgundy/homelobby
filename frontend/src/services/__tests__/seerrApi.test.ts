import { describe, expect, it, vi } from 'vitest';
import type {
  CreateMediaRequestResponse,
  SeerrDiscoverResponse,
  SeerrGenresResponse,
  SeerrHomeResponse,
  SeerrIssuesListResponse,
  SeerrMediaDetail,
  SeerrRequestsListResponse,
} from '@homelobby/shared';
import { ApiError } from '../api';
import {
  cancelSeerrRequest,
  fetchSeerrGenreDiscover,
  fetchSeerrGenres,
  fetchSeerrHome,
  fetchSeerrMediaDetail,
  fetchSeerrMyIssues,
  fetchSeerrRequests,
  submitSeerrMediaRequest,
} from '../seerrApi';

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('seerrApi client', () => {
  it('fetchSeerrHome requests /api/requests/media/home and parses response', async () => {
    const sample: SeerrHomeResponse = {
      configured: true,
      rows: [
        {
          key: 'trending',
          title: 'Trending',
          feed: 'trending',
          items: [
            {
              id: 603,
              mediaType: 'movie',
              title: 'The Matrix',
              overview: 'A computer hacker learns about the true nature of reality.',
              releaseDate: '1999-03-31',
              posterUrl: 'https://image.tmdb.org/t/p/w342/matrix.jpg',
              backdropUrl: 'https://image.tmdb.org/t/p/w780/matrix-bg.jpg',
              voteAverage: 8.2,
              status: 'available',
            },
          ],
        },
      ],
    };

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sample));
    const result = await fetchSeerrHome(fetchMock);

    expect(result).toEqual(sample);
    expect(fetchMock).toHaveBeenCalledWith('/api/requests/media/home', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('fetchSeerrMediaDetail requests /api/requests/media/detail/:mediaType/:id and parses response', async () => {
    const sample: SeerrMediaDetail = {
      id: 1396,
      mediaType: 'tv',
      title: 'Breaking Bad',
      tagline: 'Change the equation.',
      overview: 'A high school chemistry teacher diagnosed with inoperable lung cancer.',
      releaseDate: '2008-01-20',
      runtime: 45,
      voteAverage: 8.9,
      posterUrl: 'https://image.tmdb.org/t/p/w342/bb.jpg',
      backdropUrl: 'https://image.tmdb.org/t/p/w780/bb-bg.jpg',
      genres: ['Drama', 'Crime'],
      status: 'partially_available',
      status4k: 'unknown',
      releaseStatus: 'Ended',
      seasons: [
        {
          seasonNumber: 1,
          name: 'Season 1',
          episodeCount: 7,
          airDate: '2008-01-20',
          status: 'available',
        },
        {
          seasonNumber: 2,
          name: 'Season 2',
          episodeCount: 13,
          airDate: '2009-03-08',
          status: 'unknown',
        },
      ],
    };

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sample));
    const result = await fetchSeerrMediaDetail('tv', 1396, fetchMock);

    expect(result).toEqual(sample);
    expect(fetchMock).toHaveBeenCalledWith('/api/requests/media/detail/tv/1396', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('fetchSeerrRequests sends filter and take query params and parses seerrUrl', async () => {
    const sample: SeerrRequestsListResponse = {
      configured: true,
      scope: 'mine',
      totalResults: 1,
      hasMore: false,
      seerrUrl: 'http://192.168.1.10:5055',
      requests: [
        {
          id: 42,
          mediaType: 'tv',
          mediaId: 1396,
          title: 'Breaking Bad',
          posterUrl: null,
          releaseDate: '2008-01-20',
          status: 'pending',
          mediaStatus: 'pending',
          is4k: false,
          seasons: [1, 2],
          requestedBy: 'alice',
          canCancel: false,
          cancelRemovesRecordOnly: false,
          createdAt: '2026-01-15T12:00:00.000Z',
        },
      ],
    };

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sample));
    const result = await fetchSeerrRequests({ filter: 'pending', take: 25 }, fetchMock);

    expect(result).toEqual(sample);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/requests/media/requests?filter=pending&take=25',
      {
        method: 'GET',
        credentials: 'same-origin',
      },
    );
  });

  it('fetchSeerrRequests omits filter when set to all', async () => {
    const sample: SeerrRequestsListResponse = {
      configured: true,
      scope: 'mine',
      totalResults: 0,
      hasMore: false,
      seerrUrl: null,
      requests: [],
    };

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sample));
    const result = await fetchSeerrRequests({ filter: 'all' }, fetchMock);

    expect(result.seerrUrl).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith('/api/requests/media/requests', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('submitSeerrMediaRequest sends seasons, is4k, and X-CSRF-Token header', async () => {
    const responseBody: CreateMediaRequestResponse = {
      ok: true,
      requestId: 99,
      status: 'pending',
      canCancel: true,
      cancelRemovesRecordOnly: false,
    };

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(createJsonResponse(responseBody, 201));

    const result = await submitSeerrMediaRequest(
      {
        mediaType: 'tv',
        mediaId: 1396,
        seasons: [1, 2],
        is4k: true,
      },
      'csrf-token-123',
      fetchMock,
    );

    expect(result).toEqual(responseBody);
    expect(fetchMock).toHaveBeenCalledWith('/api/requests/media', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'csrf-token-123',
      },
      body: JSON.stringify({
        mediaType: 'tv',
        mediaId: 1396,
        seasons: [1, 2],
        is4k: true,
      }),
      credentials: 'same-origin',
    });
  });

  it('cancelSeerrRequest sends DELETE with X-CSRF-Token header', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(createJsonResponse({ ok: true }, 200));

    await cancelSeerrRequest(42, 'csrf-delete-1', fetchMock);

    expect(fetchMock).toHaveBeenCalledWith('/api/requests/media/requests/42', {
      method: 'DELETE',
      headers: {
        'X-CSRF-Token': 'csrf-delete-1',
      },
      credentials: 'same-origin',
    });
  });

  it('throws ApiError with server error message when response is not ok', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(createJsonResponse({ error: 'Seerr request failed' }, 502));

    await expect(fetchSeerrHome(fetchMock)).rejects.toMatchObject({
      name: 'ApiError',
      message: 'Seerr request failed',
      status: 502,
    });
    expect(ApiError).toBeDefined();
  });

  it('fetchSeerrGenres requests /api/requests/media/genres/:mediaType and parses response', async () => {
    const sample: SeerrGenresResponse = {
      configured: true,
      mediaType: 'movie',
      genres: [
        { id: 28, name: 'Action' },
        { id: 878, name: 'Science Fiction' },
      ],
    };

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sample));
    const result = await fetchSeerrGenres('movie', fetchMock);

    expect(result).toEqual(sample);
    expect(fetchMock).toHaveBeenCalledWith('/api/requests/media/genres/movie', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('fetchSeerrGenreDiscover requests /api/requests/media/genre/:mediaType/:genreId?page=…', async () => {
    const sample: SeerrDiscoverResponse = {
      configured: true,
      feed: 'tv',
      query: '18',
      page: 2,
      totalPages: 5,
      results: [
        {
          id: 1396,
          mediaType: 'tv',
          title: 'Breaking Bad',
          overview: 'A chemistry teacher turns to cooking meth.',
          releaseDate: '2008-01-20',
          posterUrl: 'https://image.tmdb.org/t/p/w342/bb.jpg',
          backdropUrl: null,
          voteAverage: 8.9,
          status: 'available',
        },
      ],
    };

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sample));
    const result = await fetchSeerrGenreDiscover('tv', 18, 2, fetchMock);

    expect(result).toEqual(sample);
    expect(fetchMock).toHaveBeenCalledWith('/api/requests/media/genre/tv/18?page=2', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('fetchSeerrMyIssues requests /api/requests/media/issues and parses response', async () => {
    const sample: SeerrIssuesListResponse = {
      configured: true,
      issues: [
        {
          id: 7,
          issueType: 'audio',
          status: 'open',
          message: 'Audio track is out of sync.',
          mediaType: 'movie',
          mediaId: 603,
          mediaTitle: 'The Matrix',
          createdAt: '2026-02-10T10:00:00.000Z',
        },
      ],
    };

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sample));
    const result = await fetchSeerrMyIssues(fetchMock);

    expect(result).toEqual(sample);
    expect(fetchMock).toHaveBeenCalledWith('/api/requests/media/issues', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

});
