import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '@homelobby/shared';
import { loadConfig } from '../config.js';
import { createTrackseerrClient } from '../providers/index.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

const USER: AuthUser = {
  id: 1,
  plexUserId: '55501',
  authProvider: 'plex',
  subject: null,
  username: 'alice',
  email: 'alice@example.com',
  thumb: null,
  role: 'user',
};

function makeClient(fetchImpl: typeof fetch) {
  const config = loadConfig({
    NODE_ENV: 'test',
    COOKIE_SECURE: 'false',
    TRACKSEERR_URL: 'http://192.168.1.10:5251',
    TRACKSEERR_API_KEY: 'trackseerr-secret-key',
  });
  return createTrackseerrClient({ config, fetchImpl });
}

describe('TrackSeerr scrobble config contract', () => {
  it('normalizes the real GET /api/scrobbles/config payload', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            scrobbling_enabled: true,
            lastfm_connected: true,
            lastfm_username: 'alice-fm',
            listenbrainz_connected: false,
            listenbrainz_username: null,
            updated_at: '2026-12-17T10:00:00Z',
          }),
          { status: 200, headers: JSON_HEADERS },
        ),
    );
    const config = await makeClient(fetchMock).getScrobbleConfig(USER);
    expect(config).toEqual({
      scrobblingEnabled: true,
      lastfmConnected: true,
      lastfmUsername: 'alice-fm',
      listenbrainzConnected: false,
      listenbrainzUsername: null,
    });
  });

  it('maps the update patch onto the real PUT body fields', async () => {
    let body: Record<string, unknown> | undefined;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (_input, init) => {
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          scrobbling_enabled: true,
          lastfm_connected: false,
          lastfm_username: null,
          listenbrainz_connected: true,
          listenbrainz_username: 'alice-lb',
        }),
        { status: 200, headers: JSON_HEADERS },
      );
    });
    const updated = await makeClient(fetchMock).updateScrobbleConfig(
      { scrobblingEnabled: true, listenbrainzToken: 'tok', unlinkLastfm: true },
      USER,
    );
    expect(body).toEqual({ scrobbling_enabled: true, listenbrainz_token: 'tok', unlink_lastfm: true });
    expect(updated.listenbrainzConnected).toBe(true);
    expect(updated.listenbrainzUsername).toBe('alice-lb');
  });
});
