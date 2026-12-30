import { describe, expect, it, vi } from 'vitest';
import type { MusicDiscoverResponse, SeerrDiscoverResponse } from '@homelobby/shared';
import {
  fetchMediaDiscover,
  fetchMusicDiscover,
  postMediaRequest,
  postMusicRequest,
} from '../index';

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('requests API client', () => {
  it('fetchMediaDiscover and postMediaRequest send expected URLs and CSRF headers', async () => {
    const sample: SeerrDiscoverResponse = {
      configured: true,
      feed: 'movies',
      query: 'matrix',
      page: 1,
      totalPages: 1,
      results: [
        {
          id: 603,
          mediaType: 'movie',
          title: 'The Matrix',
          overview: 'Overview',
          releaseDate: '1999-03-31',
          posterUrl: 'https://image.tmdb.org/t/p/w342/matrix.jpg',
          voteAverage: 8.2,
          status: 'unknown',
        },
      ],
    };

    const getFetch = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sample));
    const res = await fetchMediaDiscover({ feed: 'movies', query: 'matrix' }, getFetch);
    expect(res).toEqual(sample);
    expect(getFetch).toHaveBeenCalledWith('/api/requests/media?feed=movies&q=matrix', {
      method: 'GET',
      credentials: 'same-origin',
    });

    const postFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(createJsonResponse({ ok: true, requestId: 12, status: 'pending' }, 201));
    const created = await postMediaRequest(
      { mediaType: 'movie', mediaId: 603 },
      'csrf-media-1',
      postFetch,
    );
    expect(created).toEqual({
      ok: true,
      requestId: 12,
      status: 'pending',
      canCancel: false,
      cancelRemovesRecordOnly: false,
    });
    expect(postFetch).toHaveBeenCalledWith('/api/requests/media', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'csrf-media-1',
      },
      body: JSON.stringify({ mediaType: 'movie', mediaId: 603 }),
      credentials: 'same-origin',
    });
  });

  it('fetchMusicDiscover and postMusicRequest send expected URLs and CSRF headers', async () => {
    const sample: MusicDiscoverResponse = {
      configured: true,
      feed: 'trending',
      query: 'daft punk',
      items: [
        {
          id: 'itunes:album:1',
          itemType: 'album',
          title: 'Discovery',
          artist: 'Daft Punk',
          album: 'Discovery',
          coverUrl: 'https://example.com/cover.jpg',
          releaseDate: '2001-03-12',
          status: 'none',
          requestStatus: null,
        },
      ],
    };

    const getFetch = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sample));
    const res = await fetchMusicDiscover(
      { feed: 'trending', query: 'daft punk', type: 'album' },
      getFetch,
    );
    expect(res).toEqual(sample);
    expect(getFetch).toHaveBeenCalledWith(
      '/api/requests/music?feed=trending&q=daft+punk&type=album',
      {
        method: 'GET',
        credentials: 'same-origin',
      },
    );

    const postFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        createJsonResponse({ ok: true, requestId: 'req-1', status: 'pending' }, 201),
      );
    const created = await postMusicRequest(
      {
        itemType: 'album',
        title: 'Discovery',
        artist: 'Daft Punk',
        album: 'Discovery',
        coverUrl: null,
        releaseDate: null,
        foreignId: 'itunes:album:1',
      },
      'csrf-music-1',
      postFetch,
    );
    expect(created).toEqual({
      ok: true,
      requestId: 'req-1',
      status: 'pending',
      canCancel: false,
      cancelRemovesRecordOnly: false,
    });
  });
});
