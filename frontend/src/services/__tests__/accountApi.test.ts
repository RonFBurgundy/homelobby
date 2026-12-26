import { describe, expect, it, vi } from 'vitest';
import type {
  AccountSummaryResponse,
  SeerrUserNotificationSettings,
  TrackseerrNotificationInboxResponse,
  TrackseerrPlaceSuggestion,
  TrackseerrScrobbleConfig,
} from '@homelobby/shared';
import { ApiError } from '../api';
import {
  deleteLocalNotification,
  fetchAccountSummary,
  fetchTrackseerrNotificationInbox,
  markAllTrackseerrNotificationsRead,
  searchTrackseerrLocations,
  updateSeerrNotifications,
  updateTrackseerrScrobbles,
} from '../accountApi';

function createJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('accountApi client', () => {
  it('fetchAccountSummary requests GET /api/account/summary and parses payload', async () => {
    const sample: AccountSummaryResponse = {
      user: {
        id: 1,
        plexId: 'plex-123',
        username: 'alice',
        email: 'alice@example.com',
        thumb: null,
        role: 'user',
      },
      integrations: {
        seerr: {
          quota: {
            seerrUserId: 10,
            email: 'alice@example.com',
            requestCount: 4,
            movie: { limit: 5, days: 7, used: 1, remaining: 4, restricted: false },
            tv: { limit: null, days: 7, used: 2, remaining: null, restricted: false },
          },
          notifications: {
            emailEnabled: true,
            discordEnabled: false,
            discordIds: null,
            telegramEnabled: false,
            webPushEnabled: true,
            notificationTypes: { email: 1 },
          },
        },
        trackseerr: {
          requiresUserAuth: false,
          accountLinked: true,
          quota: null,
          autoApprove: null,
          username: 'alice',
          role: 'user',
          scrobbles: {
            scrobblingEnabled: true,
            lastfmConnected: false,
            lastfmUsername: null,
            listenbrainzConnected: true,
            listenbrainzUsername: 'alice-lb',
          },
          location: null,
        },
      },
      quotas: [],
    };

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(sample));
    const result = await fetchAccountSummary(fetchMock);

    expect(result).toEqual(sample);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/account/summary',
      expect.objectContaining({ method: 'GET', credentials: 'same-origin' }),
    );
  });

  it('updateSeerrNotifications sends PUT /api/account/seerr/notifications with CSRF header', async () => {
    const updated: SeerrUserNotificationSettings = {
      emailEnabled: true,
      discordEnabled: true,
      discordIds: '123456789',
      telegramEnabled: false,
      webPushEnabled: false,
      notificationTypes: {},
    };

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(updated));
    const result = await updateSeerrNotifications(
      { discordEnabled: true, discordIds: '123456789' },
      'csrf-abc',
      fetchMock,
    );

    expect(result).toEqual(updated);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/account/seerr/notifications',
      expect.objectContaining({
        method: 'PUT',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': 'csrf-abc',
        },
        body: JSON.stringify({ discordEnabled: true, discordIds: '123456789' }),
      }),
    );
  });

  it('updateTrackseerrScrobbles sends PUT /api/account/trackseerr/scrobbles with CSRF header', async () => {
    const updated: TrackseerrScrobbleConfig = {
      scrobblingEnabled: true,
      lastfmConnected: false,
      lastfmUsername: null,
      listenbrainzConnected: true,
      listenbrainzUsername: 'alice-lb',
    };

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(updated));
    const result = await updateTrackseerrScrobbles(
      { scrobblingEnabled: true, listenbrainzToken: 'lb-secret' },
      'csrf-xyz',
      fetchMock,
    );

    expect(result).toEqual(updated);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/account/trackseerr/scrobbles',
      expect.objectContaining({
        method: 'PUT',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': 'csrf-xyz',
        },
      }),
    );
  });

  it('searchTrackseerrLocations requests GET /api/account/trackseerr/location/search and returns items', async () => {
    const places: TrackseerrPlaceSuggestion[] = [
      {
        label: 'Austin, TX, US',
        city: 'Austin',
        region: 'TX',
        countryCode: 'US',
        latitude: 30.2672,
        longitude: -97.7431,
      },
    ];

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(createJsonResponse({ configured: true, items: places }));
    const result = await searchTrackseerrLocations('Austin', fetchMock);

    expect(result).toEqual(places);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/account/trackseerr/location/search?q=Austin',
      expect.objectContaining({ method: 'GET', credentials: 'same-origin' }),
    );
  });

  it('fetchTrackseerrNotificationInbox requests GET /api/account/trackseerr/notifications/inbox', async () => {
    const inbox: TrackseerrNotificationInboxResponse = {
      configured: true,
      items: [
        {
          id: 'notif-1',
          event: 'album_available',
          title: 'Album Available',
          message: 'Your requested album is now available.',
          link: null,
          createdAt: '2026-12-14T10:00:00Z',
          readAt: null,
        },
      ],
      total: 1,
      unread: 1,
    };

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse(inbox));
    const result = await fetchTrackseerrNotificationInbox(fetchMock);

    expect(result).toEqual(inbox);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/account/trackseerr/notifications/inbox',
      expect.objectContaining({ method: 'GET', credentials: 'same-origin' }),
    );
  });

  it('markAllTrackseerrNotificationsRead sends POST /api/account/trackseerr/notifications/inbox/read-all with CSRF header', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(createJsonResponse({ ok: true }));
    await markAllTrackseerrNotificationsRead('csrf-readall', fetchMock);

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/account/trackseerr/notifications/inbox/read-all',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'X-CSRF-Token': 'csrf-readall',
        },
      }),
    );
  });

  it('throws ApiError with server message on non-OK responses', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(createJsonResponse({ error: 'TrackSeerr is not configured' }, 503));

    await expect(fetchAccountSummary(fetchMock)).rejects.toThrowError(ApiError);
  });
});

describe('deleteLocalNotification', () => {
  it('sends DELETE with the CSRF header to the local inbox item', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    await deleteLocalNotification(42, 'tok', fetchImpl as unknown as typeof fetch);
    const call = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe('/api/account/notifications/inbox/42');
    expect(call[1].method).toBe('DELETE');
    expect(JSON.stringify(call[1].headers).toLowerCase()).toContain('tok');
  });
});
