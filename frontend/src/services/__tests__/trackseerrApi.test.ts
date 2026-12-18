import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import {
  createMusicPlaylist,
  createTrackseerrIssue,
  deleteMusicPlaylist,
  deleteMusicRequest,
  fetchMusicAccount,
  fetchMusicDetail,
  fetchMusicForMe,
  fetchMusicLayout,
  fetchMusicPlaylists,
  fetchMusicPlaylistTracks,
  fetchMusicRequests,
  fetchShelfmarkStatus,
  fetchTrackseerrConcertsNearMe,
  fetchTrackseerrIssues,
  fetchTrackseerrSavedConcerts,
  refreshMusicForMe,
  saveTrackseerrConcert,
  searchMusicUnified,
  searchShelfmarkBooks,
  toggleMusicPlaylistEnabled,
  unsaveTrackseerrConcert,
  updateMusicLayout,
} from '../trackseerrApi';

function createJsonResponse(body: unknown, status = 200, statusText = 'OK'): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('trackseerrApi', () => {
  it('fetchMusicForMe parses personalized discovery rows', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({
        configured: true,
        rows: [
          {
            key: 'for-you-1',
            title: 'Because you listened to Daft Punk',
            kind: 'recommendations',
            items: [
              {
                id: 'alb-1',
                itemType: 'album',
                title: 'Discovery',
                artist: 'Daft Punk',
                album: 'Discovery',
                coverUrl: 'https://example.com/discovery.jpg',
                releaseDate: '2001-03-12',
                status: 'available',
                requestStatus: null,
                artistDiscoveryId: 'art-1',
                albumDiscoveryId: 'alb-1',
              },
            ],
          },
        ],
        setup: null,
      }),
    );

    const res = await fetchMusicForMe(mockFetch);

    expect(res.configured).toBe(true);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]?.items[0]?.title).toBe('Discovery');
    expect(mockFetch).toHaveBeenCalledWith('/api/requests/music/for-me', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('fetchMusicDetail encodes kind and id and parses album/artist details', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({
        kind: 'album',
        id: 'alb/42',
        title: 'Random Access Memories',
        artist: 'Daft Punk',
        coverUrl: null,
        releaseDate: '2013-05-17',
        status: null,
        tracks: [
          {
            id: 'trk-1',
            title: 'Give Life Back to Music',
            trackNumber: 1,
            durationSeconds: 274,
            status: 'available',
          },
        ],
        albums: [],
      }),
    );

    const detail = await fetchMusicDetail('album', 'alb/42', mockFetch);

    expect(detail.kind).toBe('album');
    expect(detail.tracks[0]?.durationSeconds).toBe(274);
    expect(mockFetch).toHaveBeenCalledWith('/api/requests/music/detail/album/alb%2F42', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('fetchMusicRequests fetches user-scoped requests and parses trackseerrUrl', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({
        configured: true,
        scope: 'mine',
        trackseerrUrl: 'https://trackseerr.local',
        requests: [
          {
            id: 'req-1',
            userId: '10',
            itemType: 'album',
            title: 'Mezzanine',
            artist: 'Massive Attack',
            album: 'Mezzanine',
            coverUrl: null,
            status: 'pending',
            currentQuality: 'FLAC 16bit',
            statusMessage: 'Queued for download',
            createdAt: '2026-12-14T00:00:00.000Z',
            group: null,
          },
        ],
      }),
    );

    const res = await fetchMusicRequests({}, mockFetch);

    expect(res.scope).toBe('mine');
    expect(res.trackseerrUrl).toBe('https://trackseerr.local');
    expect(res.requests[0]?.currentQuality).toBe('FLAC 16bit');
    expect(mockFetch).toHaveBeenCalledWith('/api/requests/music/requests', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('deleteMusicRequest sends DELETE with CSRF header', async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    await deleteMusicRequest('req-1', 'csrf-123', mockFetch);

    expect(mockFetch).toHaveBeenCalledWith('/api/requests/music/requests/req-1', {
      method: 'DELETE',
      headers: { 'X-CSRF-Token': 'csrf-123' },
      credentials: 'same-origin',
    });
  });

  it('fetchMusicPlaylists and fetchMusicPlaylistTracks parse playlists and tracks', async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        createJsonResponse({
          configured: true,
          trackseerrUrl: 'https://trackseerr.local',
          playlists: [
            {
              id: 'pl-1',
              name: 'Late Night Synth',
              service: 'spotify',
              description: 'Synthwave favorites',
              posterUrl: null,
              enabled: true,
              trackCount: 12,
              missingCount: null,
              availableCount: null,
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        createJsonResponse({
          playlistId: 'pl-1',
          tracks: [
            {
              title: 'Nightcall',
              artist: 'Kavinsky',
              album: 'OutRun',
              position: 1,
              availability: 'available',
              requestState: null,
              requestable: false,
            },
          ],
          total: 1,
          missing: 0,
          synced: true,
        }),
      );

    const playlists = await fetchMusicPlaylists(mockFetch);
    const tracks = await fetchMusicPlaylistTracks('pl-1', mockFetch);

    expect(playlists.playlists[0]?.name).toBe('Late Night Synth');
    expect(playlists.trackseerrUrl).toBe('https://trackseerr.local');
    expect(tracks.tracks[0]?.title).toBe('Nightcall');
    expect(mockFetch).toHaveBeenNthCalledWith(1, '/api/requests/music/playlists', {
      method: 'GET',
      credentials: 'same-origin',
    });
    expect(mockFetch).toHaveBeenNthCalledWith(2, '/api/requests/music/playlists/pl-1/tracks', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('fetchMusicAccount parses account summary', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({
        configured: true,
        trackseerrUrl: 'https://trackseerr.local',
        username: 'alice',
        plexUserId: 'plex-123',
        accountApiAvailable: true,
        totalRequests: 8,
        availableRequests: 5,
        pendingRequests: 3,
        playlistCount: 2,
      }),
    );

    const account = await fetchMusicAccount(mockFetch);

    expect(account.username).toBe('alice');
    expect(account.totalRequests).toBe(8);
    expect(mockFetch).toHaveBeenCalledWith('/api/requests/music/account', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('searchShelfmarkBooks passes query and sort parameter and parses rich results', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({
        query: 'Dune',
        source: 'shelfmark',
        results: [
          {
            externalId: 'sm-1',
            title: 'Dune',
            authors: ['Frank Herbert'],
            publishYear: 1965,
            isbn: '9780441172719',
            coverUrl: '/api/requests/books/cover?url=...',
            description: 'Desert planet Arrakis.',
            seriesName: 'Dune',
            seriesPosition: 1,
            rating: '4.6',
            provider: 'hardcover',
            sourceUrl: null,
          },
        ],
      }),
    );

    const res = await searchShelfmarkBooks('Dune', 'series_order', mockFetch);

    expect(res.source).toBe('shelfmark');
    expect(res.results[0]?.seriesName).toBe('Dune');
    expect(res.results[0]?.seriesPosition).toBe(1);
    expect(mockFetch).toHaveBeenCalledWith('/api/requests/books/search?q=Dune&sort=series_order', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('fetchShelfmarkStatus parses live download queue', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({
        configured: true,
        reachable: true,
        activeCount: 1,
        completeCount: 4,
        errorCount: 0,
        items: [
          {
            id: 'q-1',
            title: 'Dune Messiah',
            author: 'Frank Herbert',
            status: 'downloading',
            progress: 42,
            format: 'epub',
            statusMessage: 'Fetching from mirror',
          },
        ],
      }),
    );

    const status = await fetchShelfmarkStatus(mockFetch);

    expect(status.reachable).toBe(true);
    expect(status.activeCount).toBe(1);
    expect(status.items[0]?.progress).toBe(42);
    expect(mockFetch).toHaveBeenCalledWith('/api/requests/books/shelfmark-status', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('searchMusicUnified fetches grouped artists, albums, and tracks', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      createJsonResponse({
        configured: true,
        query: 'daft punk',
        artists: [
          {
            id: 'art-1',
            itemType: 'artist',
            title: 'Daft Punk',
            artist: 'Daft Punk',
            album: null,
            coverUrl: null,
            releaseDate: null,
            status: 'available',
            requestStatus: null,
            artistDiscoveryId: 'art-1',
            albumDiscoveryId: null,
          },
        ],
        albums: [
          {
            id: 'alb-1',
            itemType: 'album',
            title: 'Discovery',
            artist: 'Daft Punk',
            album: 'Discovery',
            coverUrl: null,
            releaseDate: '2001-03-12',
            status: null,
            requestStatus: null,
            artistDiscoveryId: 'art-1',
            albumDiscoveryId: 'alb-1',
          },
        ],
        tracks: [
          {
            id: 'trk-1',
            itemType: 'track',
            title: 'One More Time',
            artist: 'Daft Punk',
            album: 'Discovery',
            coverUrl: null,
            releaseDate: '2000-11-30',
            status: null,
            requestStatus: null,
            artistDiscoveryId: 'art-1',
            albumDiscoveryId: 'alb-1',
          },
        ],
      }),
    );

    const res = await searchMusicUnified('  daft punk  ', mockFetch);

    expect(res.artists).toHaveLength(1);
    expect(res.albums).toHaveLength(1);
    expect(res.tracks).toHaveLength(1);
    expect(mockFetch).toHaveBeenCalledWith('/api/requests/music/search?q=daft+punk', {
      method: 'GET',
      credentials: 'same-origin',
    });
  });

  it('fetchMusicLayout, updateMusicLayout, and refreshMusicForMe manage For Me layout', async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        createJsonResponse({
          configured: true,
          rows: [
            { key: 'for-you-1', title: 'For You', hidden: false },
            { key: 'trending', title: 'Trending', hidden: true },
          ],
        }),
      )
      .mockResolvedValueOnce(
        createJsonResponse({
          configured: true,
          rows: [
            { key: 'trending', title: 'Trending', hidden: false },
            { key: 'for-you-1', title: 'For You', hidden: false },
          ],
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const current = await fetchMusicLayout(mockFetch);
    const updated = await updateMusicLayout(
      {
        rows: [
          { key: 'trending', hidden: false },
          { key: 'for-you-1', hidden: false },
        ],
      },
      'csrf-123',
      mockFetch,
    );
    await refreshMusicForMe('csrf-123', mockFetch);

    expect(current.rows[1]?.hidden).toBe(true);
    expect(updated.rows[0]?.key).toBe('trending');
    expect(mockFetch).toHaveBeenNthCalledWith(1, '/api/requests/music/for-me/layout', {
      method: 'GET',
      credentials: 'same-origin',
    });
    expect(mockFetch).toHaveBeenNthCalledWith(2, '/api/requests/music/for-me/layout', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'csrf-123',
      },
      body: JSON.stringify({
        rows: [
          { key: 'trending', hidden: false },
          { key: 'for-you-1', hidden: false },
        ],
      }),
      credentials: 'same-origin',
    });
    expect(mockFetch).toHaveBeenNthCalledWith(3, '/api/requests/music/for-me/refresh', {
      method: 'POST',
      headers: { 'X-CSRF-Token': 'csrf-123' },
      credentials: 'same-origin',
    });
  });

  it('createMusicPlaylist, toggleMusicPlaylistEnabled, and deleteMusicPlaylist mutate playlists with CSRF', async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        createJsonResponse(
          {
            playlist: {
              id: 'pl/new',
              name: 'Midnight Drive',
              service: 'spotify',
              description: 'Night synth',
              posterUrl: null,
              enabled: true,
              trackCount: 15,
              missingCount: null,
              availableCount: null,
            },
          },
          201,
          'Created',
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));

    const created = await createMusicPlaylist(
      { urlOrId: 'https://open.spotify.com/playlist/123', service: 'spotify' },
      'csrf-abc',
      mockFetch,
    );
    await toggleMusicPlaylistEnabled('pl/new', false, 'csrf-abc', mockFetch);
    await deleteMusicPlaylist('pl/new', 'csrf-abc', mockFetch);

    expect(created.playlist.id).toBe('pl/new');
    expect(created.playlist.name).toBe('Midnight Drive');
    expect(mockFetch).toHaveBeenNthCalledWith(1, '/api/requests/music/playlists', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'csrf-abc',
      },
      body: JSON.stringify({
        urlOrId: 'https://open.spotify.com/playlist/123',
        service: 'spotify',
      }),
      credentials: 'same-origin',
    });
    expect(mockFetch).toHaveBeenNthCalledWith(2, '/api/requests/music/playlists/pl%2Fnew/enabled', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'csrf-abc',
      },
      body: JSON.stringify({ enabled: false }),
      credentials: 'same-origin',
    });
    expect(mockFetch).toHaveBeenNthCalledWith(3, '/api/requests/music/playlists/pl%2Fnew', {
      method: 'DELETE',
      headers: { 'X-CSRF-Token': 'csrf-abc' },
      credentials: 'same-origin',
    });
  });

  it('throws ApiError with backend message on HTTP errors', async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(createJsonResponse({ error: 'TrackSeerr unavailable' }, 502, 'Bad Gateway'));

    await expect(fetchMusicForMe(mockFetch)).rejects.toEqual(
      expect.objectContaining({
        name: 'ApiError',
        status: 502,
        message: 'TrackSeerr unavailable',
      }),
    );
    await expect(
      fetchMusicForMe(
        vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse({}, 500, 'Internal Server Error')),
      ),
    ).rejects.toBeInstanceOf(ApiError);
  });

  it('fetches concerts near me and saved shows, and saves/unsaves with CSRF', async () => {
    const showPayload = {
      id: 'evt-101',
      name: 'Khruangbin Live',
      artistName: 'Khruangbin',
      localDate: '2026-08-14',
      startsAt: '2026-08-14T20:00:00Z',
      venueName: 'Red Rocks',
      city: 'Morrison',
      region: 'CO',
      countryCode: 'US',
      distanceKm: 18.5,
      ticketUrl: 'https://tickets.example.com/101',
      imageUrl: 'https://img.example.com/101.jpg',
      saved: false,
    };

    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        createJsonResponse({ configured: true, locationConfigured: true, items: [showPayload] }),
      )
      .mockResolvedValueOnce(
        createJsonResponse({
          configured: true,
          items: [{ ...showPayload, saved: true }],
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const nearMe = await fetchTrackseerrConcertsNearMe(mockFetch);
    expect(nearMe.configured).toBe(true);
    expect(nearMe.locationConfigured).toBe(true);
    expect(nearMe.items[0]?.venueName).toBe('Red Rocks');

    const saved = await fetchTrackseerrSavedConcerts(mockFetch);
    expect(saved.items[0]?.saved).toBe(true);

    await saveTrackseerrConcert('evt/101', 'csrf-123', mockFetch);
    expect(mockFetch).toHaveBeenNthCalledWith(3, '/api/requests/music/concerts/saved/evt%2F101', {
      method: 'PUT',
      headers: { 'X-CSRF-Token': 'csrf-123' },
      credentials: 'same-origin',
    });

    await unsaveTrackseerrConcert('evt/101', 'csrf-123', mockFetch);
    expect(mockFetch).toHaveBeenNthCalledWith(4, '/api/requests/music/concerts/saved/evt%2F101', {
      method: 'DELETE',
      headers: { 'X-CSRF-Token': 'csrf-123' },
      credentials: 'same-origin',
    });
  });

  it('fetches and creates TrackSeerr issues with CSRF', async () => {
    const issue = {
      id: 'iss-1',
      issueType: 'audio_quality',
      status: 'open',
      title: 'Low bitrate',
      message: 'Track 2 sounds clipped',
      artistName: 'Daft Punk',
      albumTitle: 'Discovery',
      createdAt: '2026-06-01T00:00:00Z',
      updatedAt: null,
    };

    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(createJsonResponse({ configured: true, items: [issue] }))
      .mockResolvedValueOnce(createJsonResponse(issue, 201));

    const list = await fetchTrackseerrIssues(mockFetch);
    expect(list.configured).toBe(true);
    expect(list.items).toHaveLength(1);

    const created = await createTrackseerrIssue(
      { issueType: 'audio_quality', message: 'Track 2 sounds clipped', mediaTitle: 'Discovery', artist: 'Daft Punk' },
      'csrf-xyz',
      mockFetch,
    );
    expect(created.id).toBe('iss-1');
    expect(mockFetch).toHaveBeenNthCalledWith(2, '/api/requests/music/issues', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'csrf-xyz',
      },
      body: JSON.stringify({
        issueType: 'audio_quality',
        message: 'Track 2 sounds clipped',
        mediaTitle: 'Discovery',
        artist: 'Daft Punk',
      }),
      credentials: 'same-origin',
    });
  });
});
