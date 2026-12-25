import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  AccountSummaryResponseSchema,
  SeerrAccountDataSchema,
  SeerrUserNotificationSettingsSchema,
  TrackseerrAccountDataSchema,
  TrackseerrConcertLocationSchema,
  TrackseerrConcertsResponseSchema,
  TrackseerrIssueItemSchema,
  TrackseerrIssuesResponseSchema,
  TrackseerrNotificationInboxResponseSchema,
  TrackseerrScrobbleConfigSchema,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createSeerrClient, createTrackseerrClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';

describe('Unified Account, Concerts & TrackSeerr Issues routes', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    if (db) {
      db.close();
      db = undefined;
    }
  });

  async function setupApp(opts: {
    readonly seerrFetch?: typeof fetch;
    readonly trackseerrFetch?: typeof fetch;
    readonly seerrLogger?: { warn(obj: Record<string, unknown>, msg: string): void };
    readonly seerrConfigured?: boolean;
    readonly trackseerrConfigured?: boolean;
    readonly role?: 'user' | 'admin';
  }): Promise<{
    app: FastifyInstance;
    cookieHeader: string;
    csrfToken: string;
  }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SEERR_URL: opts.seerrConfigured === false ? '' : 'http://192.168.1.10:5055',
      SEERR_API_KEY: opts.seerrConfigured === false ? '' : 'seerr-secret-key',
      TRACKSEERR_URL: opts.trackseerrConfigured === false ? '' : 'http://192.168.1.10:5251',
      TRACKSEERR_API_KEY: opts.trackseerrConfigured === false ? '' : 'trackseerr-secret-key',
    });

    db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: '55501',
      username: opts.role === 'admin' ? 'adminuser' : 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: opts.role ?? 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);

    app = await buildApp({
      config,
      db,
      seerr: createSeerrClient({
        config,
        fetchImpl: opts.seerrFetch,
        ...(opts.seerrLogger ? { logger: opts.seerrLogger } : {}),
      }),
      trackseerr: createTrackseerrClient({ config, fetchImpl: opts.trackseerrFetch }),
      logger: false,
    });

    return {
      app,
      cookieHeader: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
      csrfToken: session.csrfToken,
    };
  }

  it('GET /api/account/summary returns combined Seerr + TrackSeerr summary', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/v1/user') {
        return new Response(
          JSON.stringify({
            results: [{ id: 42, plexId: '55501', plexUsername: 'alice', email: 'alice@example.com' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.pathname === '/api/v1/user/42/settings/main') {
        return new Response(
          JSON.stringify({
            email: 'alice@example.com',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.pathname === '/api/v1/user/42/quota') {
        return new Response(
          JSON.stringify({
            movie: { days: 7, limit: 10, used: 3, remaining: 7, restricted: false },
            tv: { days: 7, limit: 0, used: 2, restricted: false },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.pathname === '/api/v1/user/42/requests') {
        return new Response(JSON.stringify({ pageInfo: { results: 5 }, results: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.pathname === '/api/v1/user/42/settings/notifications') {
        return new Response(
          JSON.stringify({
            emailEnabled: true,
            discordEnabled: false,
            discordId: null,
            telegramEnabled: false,
            webPushEnabled: true,
            notificationTypes: { email: 3 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/scrobbles/config') {
        return new Response(
          JSON.stringify({
            scrobbling_enabled: true,
            lastfm_connected: false,
            lastfm_username: null,
            listenbrainz_connected: true,
            listenbrainz_username: 'alice-lb',
            updated_at: '2026-12-17T10:00:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.pathname === '/api/account') {
        return new Response(
          JSON.stringify({
            id: '55501',
            username: 'alice',
            quotas: {
              tracks: 10,
              albums: null,
              discographies: 2,
              window_days: 7,
              used: { tracks: 3, albums: 1, discographies: 0 },
            },
            auto_approve: { tracks: true, albums: false, discographies: false },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.pathname === '/api/account/location') {
        return new Response(
          JSON.stringify({
            city: 'Austin',
            region: 'TX',
            country_code: 'US',
            latitude: 30.2672,
            longitude: -97.7431,
            radius_km: 50,
            label: 'Austin, TX',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const { app: server, cookieHeader } = await setupApp({ seerrFetch, trackseerrFetch });
    const res = await server.inject({
      method: 'GET',
      url: '/api/account/summary',
      headers: { cookie: cookieHeader },
    });

    expect(res.statusCode).toBe(200);
    const parsed = AccountSummaryResponseSchema.parse(res.json());
    expect(parsed.user.username).toBe('alice');
    expect(parsed.integrations.seerr).toBeDefined();
    const seerr = SeerrAccountDataSchema.parse(parsed.integrations.seerr);
    expect(seerr.quota?.seerrUserId).toBe(42);
    expect(seerr.quota?.requestCount).toBe(5);
    expect(seerr.quota?.movie.limit).toBe(10);
    expect(seerr.quota?.movie.used).toBe(3);
    expect(seerr.quota?.movie.remaining).toBe(7);
    expect(seerr.quota?.tv.limit).toBeNull();
    expect(seerr.quota?.tv.used).toBe(2);
    expect(seerr.notifications?.emailEnabled).toBe(true);
    expect(parsed.integrations.trackseerr).toBeDefined();
    const trackseerr = TrackseerrAccountDataSchema.parse(parsed.integrations.trackseerr);
    expect(trackseerr.requiresUserAuth).toBe(false);
    expect(trackseerr.scrobbles?.scrobblingEnabled).toBe(true);
    expect(trackseerr.scrobbles?.listenbrainzConnected).toBe(true);
    expect(trackseerr.scrobbles?.listenbrainzUsername).toBe('alice-lb');
    expect(trackseerr.location?.city).toBe('Austin');
    expect(trackseerr.accountLinked).toBe(true);
    expect(trackseerr.quota).toEqual({
      tracks: 10,
      albums: null,
      discographies: 2,
      windowDays: 7,
      used: { tracks: 3, albums: 1, discographies: 0 },
    });
    expect(trackseerr.autoApprove).toEqual({
      tracks: true,
      albums: false,
      discographies: false,
    });
  });

  it('GET /api/account/summary marks the account unlinked when TrackSeerr does not know the user', async () => {
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Response(JSON.stringify({ detail: 'Unknown user in X-Api-User' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    const seerrFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('Not found', { status: 404 }));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const { app: server, cookieHeader } = await setupApp({ seerrFetch, trackseerrFetch });
    const res = await server.inject({
      method: 'GET',
      url: '/api/account/summary',
      headers: { cookie: cookieHeader },
    });

    expect(res.statusCode).toBe(200);
    const parsed = AccountSummaryResponseSchema.parse(res.json());
    expect(parsed.integrations.trackseerr).toBeDefined();
    const trackseerr = TrackseerrAccountDataSchema.parse(parsed.integrations.trackseerr);
    expect(trackseerr.accountLinked).toBe(false);
    expect(trackseerr.requiresUserAuth).toBe(false);
    expect(trackseerr.quota).toBeNull();
    expect(trackseerr.autoApprove).toBeNull();
  });

  it('GET /api/account/summary returns quota null when Seerr /quota fails', async () => {
    const json = { 'Content-Type': 'application/json' };
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/v1/user') {
        return new Response(
          JSON.stringify({ results: [{ id: 42, plexId: '55501', plexUsername: 'alice' }] }),
          { status: 200, headers: json },
        );
      }
      if (url.pathname === '/api/v1/user/42/quota') {
        return new Response(JSON.stringify({ message: 'boom' }), { status: 500, headers: json });
      }
      if (url.pathname === '/api/v1/user/42/requests') {
        return new Response(JSON.stringify({ pageInfo: { results: 5 }, results: [] }), {
          status: 200,
          headers: json,
        });
      }
      return new Response('Not found', { status: 404 });
    });
    const trackseerrFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('{}', { status: 401, headers: json }));
    const warn = vi.fn();

    const { app: server, cookieHeader } = await setupApp({
      seerrFetch,
      trackseerrFetch,
      seerrLogger: { warn },
    });
    const res = await server.inject({
      method: 'GET',
      url: '/api/account/summary',
      headers: { cookie: cookieHeader },
    });

    expect(res.statusCode).toBe(200);
    const parsed = AccountSummaryResponseSchema.parse(res.json());
    const seerr = SeerrAccountDataSchema.parse(parsed.integrations.seerr);
    expect(seerr.quota).toBeNull();
    expect(warn).toHaveBeenCalled();
  });

  it('GET /api/account/summary gracefully degrades when TrackSeerr returns 401/403', async () => {
    const seerrFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ results: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const trackseerrFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ detail: 'User session required' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const { app: server, cookieHeader } = await setupApp({ seerrFetch, trackseerrFetch });
    const res = await server.inject({
      method: 'GET',
      url: '/api/account/summary',
      headers: { cookie: cookieHeader },
    });

    expect(res.statusCode).toBe(200);
    const parsed = AccountSummaryResponseSchema.parse(res.json());
    expect(parsed.integrations.trackseerr).toBeDefined();
    const trackseerr = TrackseerrAccountDataSchema.parse(parsed.integrations.trackseerr);
    expect(trackseerr.requiresUserAuth).toBe(true);
    expect(trackseerr.scrobbles).toBeNull();
    expect(trackseerr.location).toBeNull();
  });

  it('PUT /api/account/seerr/notifications enforces CSRF and proxies user notification updates', async () => {
    let postedBody: Record<string, unknown> | undefined;
    const seerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/v1/user') {
        return new Response(
          JSON.stringify({ results: [{ id: 42, plexId: '55501', plexUsername: 'alice' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.pathname === '/api/v1/user/42/settings/notifications') {
        if (init?.method === 'POST') {
          postedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
          return new Response(JSON.stringify(postedBody), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            emailEnabled: true,
            discordEnabled: false,
            discordId: null,
            telegramEnabled: false,
            webPushEnabled: false,
            notificationTypes: { email: 1 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const { app: server, cookieHeader, csrfToken } = await setupApp({ seerrFetch });

    const noCsrf = await server.inject({
      method: 'PUT',
      url: '/api/account/seerr/notifications',
      headers: { cookie: cookieHeader },
      payload: { discordEnabled: true, discordIds: '123456' },
    });
    expect(noCsrf.statusCode).toBe(403);

    const okRes = await server.inject({
      method: 'PUT',
      url: '/api/account/seerr/notifications',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: { discordEnabled: true, discordIds: '123456' },
    });
    expect(okRes.statusCode).toBe(200);
    const parsed = SeerrUserNotificationSettingsSchema.parse(okRes.json());
    expect(parsed.emailEnabled).toBe(true);
    expect(parsed.discordEnabled).toBe(true);
    expect(parsed.discordIds).toBe('123456');
    expect(postedBody?.['discordEnabled']).toBe(true);
  });

  it('PUT /api/account/trackseerr/scrobbles and /location enforce CSRF and proxy cleanly', async () => {
    let scrobbleBody: Record<string, unknown> | undefined;
    let locationBody: Record<string, unknown> | undefined;

    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/scrobbles/config' && init?.method === 'PUT') {
        scrobbleBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            scrobbling_enabled: Boolean(scrobbleBody['scrobbling_enabled']),
            lastfm_connected: false,
            lastfm_username: null,
            listenbrainz_connected: true,
            listenbrainz_username: 'alice-lb',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.pathname === '/api/account/location' && init?.method === 'PUT') {
        locationBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            city: locationBody['city'],
            region: locationBody['region'] ?? null,
            country_code: locationBody['country_code'] ?? null,
            latitude: locationBody['latitude'],
            longitude: locationBody['longitude'],
            radius_km: locationBody['radius_km'] ?? 50,
            label: `${String(locationBody['city'])}, ${String(locationBody['region'] ?? '')}`,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const { app: server, cookieHeader, csrfToken } = await setupApp({ trackseerrFetch });

    const scrobbleNoCsrf = await server.inject({
      method: 'PUT',
      url: '/api/account/trackseerr/scrobbles',
      headers: { cookie: cookieHeader },
      payload: { scrobblingEnabled: true, listenbrainzToken: 'lb-secret', unlinkLastfm: true },
    });
    expect(scrobbleNoCsrf.statusCode).toBe(403);

    const scrobbleOk = await server.inject({
      method: 'PUT',
      url: '/api/account/trackseerr/scrobbles',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: { scrobblingEnabled: true, listenbrainzToken: 'lb-secret', unlinkLastfm: true },
    });
    expect(scrobbleOk.statusCode).toBe(200);
    const scrobbleParsed = TrackseerrScrobbleConfigSchema.parse(scrobbleOk.json());
    expect(scrobbleParsed.scrobblingEnabled).toBe(true);
    expect(scrobbleParsed.listenbrainzConnected).toBe(true);
    expect(scrobbleBody?.['scrobbling_enabled']).toBe(true);
    expect(scrobbleBody?.['unlink_lastfm']).toBe(true);
    expect(scrobbleBody).not.toHaveProperty('listenbrainz_enabled');
    expect(scrobbleBody?.['listenbrainz_token']).toBe('lb-secret');

    // Unknown (removed) provider fields are stripped by the non-strict schema and never forwarded.
    const scrobbleStripped = await server.inject({
      method: 'PUT',
      url: '/api/account/trackseerr/scrobbles',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: { scrobblingEnabled: true, malojaEnabled: true },
    });
    expect(scrobbleStripped.statusCode).toBe(200);
    expect(scrobbleBody).toBeDefined();
    expect(Object.keys(scrobbleBody ?? {}).some((k) => k.toLowerCase().includes('maloja'))).toBe(false);

    const locNoCsrf = await server.inject({
      method: 'PUT',
      url: '/api/account/trackseerr/location',
      headers: { cookie: cookieHeader },
      payload: { city: 'Denver', region: 'CO', countryCode: 'US', latitude: 39.7392, longitude: -104.9903 },
    });
    expect(locNoCsrf.statusCode).toBe(403);

    const locOk = await server.inject({
      method: 'PUT',
      url: '/api/account/trackseerr/location',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        city: 'Denver',
        region: 'CO',
        countryCode: 'US',
        latitude: 39.7392,
        longitude: -104.9903,
        radiusKm: 75,
      },
    });
    expect(locOk.statusCode).toBe(200);
    const locParsed = TrackseerrConcertLocationSchema.parse(locOk.json());
    expect(locParsed.city).toBe('Denver');
    expect(locParsed.radiusKm).toBe(75);
    expect(locationBody?.['country_code']).toBe('US');
  });

  it('Notification inbox works and returns configured: false when unconfigured', async () => {
    const unconfiguredCtx = await setupApp({ trackseerrConfigured: false });
    const unconfiguredRes = await unconfiguredCtx.app.inject({
      method: 'GET',
      url: '/api/account/trackseerr/notifications/inbox',
      headers: { cookie: unconfiguredCtx.cookieHeader },
    });
    expect(unconfiguredRes.statusCode).toBe(200);
    expect(TrackseerrNotificationInboxResponseSchema.parse(unconfiguredRes.json())).toEqual({
      configured: false,
      items: [],
      total: 0,
      unread: 0,
    });

    await unconfiguredCtx.app.close();
    unconfiguredCtx.app = undefined as unknown as FastifyInstance;
    app = undefined;
    db?.close();
    db = undefined;

    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/account/notifications/inbox') {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'n1',
                event: 'album_available',
                title: 'Album ready',
                message: 'Your request is available',
                link: '/music',
                created_at: '2026-12-14T10:00:00Z',
                read_at: null,
              },
            ],
            total: 1,
            unread: 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.pathname === '/api/account/notifications/inbox/unread-count') {
        return new Response(JSON.stringify({ unread: 1 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.pathname === '/api/account/notifications/inbox/read-all' && init?.method === 'POST') {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const { app: server, cookieHeader, csrfToken } = await setupApp({ trackseerrFetch });

    const inboxRes = await server.inject({
      method: 'GET',
      url: '/api/account/trackseerr/notifications/inbox',
      headers: { cookie: cookieHeader },
    });
    expect(inboxRes.statusCode).toBe(200);
    const inboxParsed = TrackseerrNotificationInboxResponseSchema.parse(inboxRes.json());
    expect(inboxParsed.configured).toBe(true);
    expect(inboxParsed.unread).toBe(1);
    expect(inboxParsed.items[0]?.id).toBe('n1');

    const unreadRes = await server.inject({
      method: 'GET',
      url: '/api/account/trackseerr/notifications/unread-count',
      headers: { cookie: cookieHeader },
    });
    expect(unreadRes.statusCode).toBe(200);
    expect(unreadRes.json()).toEqual({ configured: true, unread: 1 });

    const readAllNoCsrf = await server.inject({
      method: 'POST',
      url: '/api/account/trackseerr/notifications/inbox/read-all',
      headers: { cookie: cookieHeader },
    });
    expect(readAllNoCsrf.statusCode).toBe(403);

    const readAllOk = await server.inject({
      method: 'POST',
      url: '/api/account/trackseerr/notifications/inbox/read-all',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
    });
    expect(readAllOk.statusCode).toBe(200);
    expect(readAllOk.json()).toEqual({ ok: true });
  });

  it('Concerts near-me, saved concerts, and TrackSeerr issues enforce auth + CSRF and proxy cleanly', async () => {
    let capturedIssueBody: Record<string, unknown> | null = null;
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/concerts/near-me') {
        return new Response(
          JSON.stringify({
            location_configured: true,
            items: [
              {
                id: 'evt-101',
                name: 'Live Tour 2026',
                artist_name: 'The Midnight',
                local_date: '2026-12-20',
                starts_at: '2026-12-20T20:00:00Z',
                venue_name: 'Stubbs',
                city: 'Austin',
                region: 'TX',
                country_code: 'US',
                distance_km: 4.2,
                ticket_url: 'https://tickets.example.com/101',
                image_url: null,
                saved: false,
              },
              {
                id: 'evt-102',
                name: 'Unsafe Ticket Show',
                artist_name: 'The Midnight',
                local_date: '2026-12-21',
                starts_at: null,
                venue_name: 'Mohawk',
                city: 'Austin',
                region: 'TX',
                country_code: 'US',
                distance_km: 5.0,
                ticket_url: 'javascript:alert(1)',
                image_url: null,
                saved: false,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.pathname === '/api/concerts/saved/evt-101' && (init?.method === 'PUT' || init?.method === 'DELETE')) {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.pathname === '/api/issues' && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'iss-1',
                issue_type: 'missing_tracks',
                status: 'open',
                media_title: 'Discovery',
                problem_details: 'Track 12 is missing',
                artist: 'Daft Punk',
                created_at: '2026-12-14T12:00:00Z',
                updated_at: null,
                last_activity_at: '2026-12-14T13:00:00Z',
                comment_count: 2,
                unread: true,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.pathname === '/api/issues' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        capturedIssueBody = body;
        return new Response(
          JSON.stringify({
            id: 'iss-2',
            issue_type: body['issue_type'],
            status: 'open',
            media_title: body['media_title'],
            problem_details: body['problem_details'],
            artist: body['artist'],
            created_at: '2026-12-15T00:00:00Z',
            updated_at: null,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const { app: server, cookieHeader, csrfToken } = await setupApp({ trackseerrFetch });

    // Auth enforcement
    const unauthConcerts = await server.inject({
      method: 'GET',
      url: '/api/requests/music/concerts/near-me',
    });
    expect(unauthConcerts.statusCode).toBe(401);

    const unauthIssues = await server.inject({
      method: 'GET',
      url: '/api/requests/music/issues',
    });
    expect(unauthIssues.statusCode).toBe(401);

    // Concerts near-me
    const nearMeRes = await server.inject({
      method: 'GET',
      url: '/api/requests/music/concerts/near-me',
      headers: { cookie: cookieHeader },
    });
    expect(nearMeRes.statusCode).toBe(200);
    const nearMeParsed = TrackseerrConcertsResponseSchema.parse(nearMeRes.json());
    expect(nearMeParsed.configured).toBe(true);
    expect(nearMeParsed.locationConfigured).toBe(true);
    expect(nearMeParsed.items[0]?.id).toBe('evt-101');
    expect(nearMeParsed.items[0]?.ticketUrl).toBe('https://tickets.example.com/101');
    expect(nearMeParsed.items[1]?.id).toBe('evt-102');
    expect(nearMeParsed.items[1]?.ticketUrl).toBeNull();

    // Save / unsave concert CSRF + success
    const saveNoCsrf = await server.inject({
      method: 'PUT',
      url: '/api/requests/music/concerts/saved/evt-101',
      headers: { cookie: cookieHeader },
    });
    expect(saveNoCsrf.statusCode).toBe(403);

    const saveOk = await server.inject({
      method: 'PUT',
      url: '/api/requests/music/concerts/saved/evt-101',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
    });
    expect(saveOk.statusCode).toBe(200);
    expect(saveOk.json()).toEqual({ ok: true });

    const unsaveOk = await server.inject({
      method: 'DELETE',
      url: '/api/requests/music/concerts/saved/evt-101',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
    });
    expect(unsaveOk.statusCode).toBe(200);
    expect(unsaveOk.json()).toEqual({ ok: true });

    // Issues list + create
    const issuesRes = await server.inject({
      method: 'GET',
      url: '/api/requests/music/issues',
      headers: { cookie: cookieHeader },
    });
    expect(issuesRes.statusCode).toBe(200);
    const issuesParsed = TrackseerrIssuesResponseSchema.parse(issuesRes.json());
    expect(issuesParsed.items[0]).toMatchObject({
      id: 'iss-1',
      title: 'Discovery',
      message: 'Track 12 is missing',
      artistName: 'Daft Punk',
      commentCount: 2,
      unread: true,
      lastActivityAt: '2026-12-14T13:00:00Z',
    });

    const createNoCsrf = await server.inject({
      method: 'POST',
      url: '/api/requests/music/issues',
      headers: { cookie: cookieHeader },
      payload: {
        issueType: 'audio_quality',
        message: 'Low bitrate rip',
        mediaTitle: 'Homework',
        artist: 'Daft Punk',
        requestId: 'req-1',
      },
    });
    expect(createNoCsrf.statusCode).toBe(403);

    const createOk = await server.inject({
      method: 'POST',
      url: '/api/requests/music/issues',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: {
        issueType: 'audio_quality',
        message: 'Low bitrate rip',
        mediaTitle: 'Homework',
        artist: 'Daft Punk',
        requestId: 'req-1',
      },
    });
    expect(createOk.statusCode).toBe(201);
    const createdIssue = TrackseerrIssueItemSchema.parse(createOk.json());
    expect(createdIssue.id).toBe('iss-2');
    expect(createdIssue.issueType).toBe('audio_quality');
    expect(capturedIssueBody).toEqual({
      media_title: 'Homework',
      artist: 'Daft Punk',
      issue_type: 'audio_quality',
      problem_details: 'Low bitrate rip',
      request_id: 'req-1',
    });
    expect(capturedIssueBody).not.toHaveProperty('album_id');

    const badType = await server.inject({
      method: 'POST',
      url: '/api/requests/music/issues',
      headers: { cookie: cookieHeader, [CSRF_HEADER_NAME]: csrfToken },
      payload: { issueType: 'poor_quality', message: 'x y z', mediaTitle: 'a', artist: 'b' },
    });
    expect(badType.statusCode).toBe(400);
  });

  it('TrackSeerr notification GET routes return HTTP 200 requiresUserAuth on 401/403 instead of 502', async () => {
    const trackseerrFetch = vi.fn<typeof fetch>().mockImplementation(async () => {
      return new Response(JSON.stringify({ detail: 'User authentication required' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const { app: server, cookieHeader } = await setupApp({ trackseerrFetch });

    const unreadRes = await server.inject({
      method: 'GET',
      url: '/api/account/trackseerr/notifications/unread-count',
      headers: { cookie: cookieHeader },
    });
    expect(unreadRes.statusCode).toBe(200);
    expect(unreadRes.json()).toEqual({ configured: true, requiresUserAuth: true, unread: 0 });

    const inboxRes = await server.inject({
      method: 'GET',
      url: '/api/account/trackseerr/notifications/inbox',
      headers: { cookie: cookieHeader },
    });
    expect(inboxRes.statusCode).toBe(200);
    expect(inboxRes.json()).toEqual({
      configured: true,
      requiresUserAuth: true,
      items: [],
      total: 0,
      unread: 0,
    });

    const prefsRes = await server.inject({
      method: 'GET',
      url: '/api/account/trackseerr/notifications/prefs',
      headers: { cookie: cookieHeader },
    });
    expect(prefsRes.statusCode).toBe(200);
    expect(prefsRes.json()).toEqual({ configured: true, requiresUserAuth: true, prefs: [] });

    const channelsRes = await server.inject({
      method: 'GET',
      url: '/api/account/trackseerr/notifications/channels',
      headers: { cookie: cookieHeader },
    });
    expect(channelsRes.statusCode).toBe(200);
    expect(channelsRes.json()).toEqual({ configured: true, requiresUserAuth: true, channels: [] });
  });
});
