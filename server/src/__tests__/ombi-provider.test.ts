import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '@homelobby/shared';
import { createOmbiClient, OmbiError } from '../providers/ombi.js';

const BASE = 'http://192.168.1.30:3579';
const KEY = 'ombi-admin-grade-key-0123';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

interface Seen {
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

function setup(handler: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  const seen: Seen[] = [];
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    seen.push({
      method: init?.method ?? 'GET',
      path: `${url.pathname}${url.search}`,
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body ? (JSON.parse(String(init.body)) as unknown) : null,
    });
    return handler(url, init ?? {});
  });
  return { client: createOmbiClient({ baseUrl: BASE, apiKey: KEY, fetchImpl }), fetchImpl, seen };
}

const USERS = [
  {
    id: 'u-admin',
    userName: 'Admin',
    emailAddress: 'admin@example.com',
    password: 'must-never-leak',
    userType: 2,
    providerUserId: '777',
    claims: [{ value: 'Admin', enabled: true }],
  },
  {
    id: 'u-alice',
    userName: 'alice',
    emailAddress: 'alice@example.com',
    password: 'must-never-leak',
    userType: 2,
    providerUserId: '1234',
    claims: [{ value: 'RequestMovie', enabled: true }],
  },
  {
    id: 'u-jelly',
    userName: 'bob',
    emailAddress: null,
    userType: 5,
    providerUserId: 'AB12CD34-0000-1111-2222-333344445555',
    claims: [],
  },
  { id: 'u-emby', userName: 'bob', emailAddress: null, userType: 3, providerUserId: 'EE11AA22BB33CC44DD55EE66FF778899', claims: [] },
  { id: 'u-plexbob', userName: 'bob', emailAddress: null, userType: 2, providerUserId: '4321', claims: [] },
  { id: 'u-local', userName: 'oidcdana', emailAddress: 'dana@example.com', userType: 1, providerUserId: null, claims: [] },
];

const hlUser = (over: Partial<AuthUser>): AuthUser => ({
  id: 1,
  plexUserId: null,
  authProvider: 'oidc',
  subject: null,
  username: 'x',
  email: null,
  thumb: null,
  role: 'user',
  ...over,
});

const movieRow = (over: Record<string, unknown> = {}) => ({
  id: 7,
  theMovieDbId: 603,
  title: 'The Matrix',
  posterPath: '/dXN.jpg',
  releaseDate: '1999-03-31T00:00:00Z',
  requestedDate: '2026-12-23T20:06:05Z',
  approved: false,
  available: false,
  denied: null,
  requestedUser: { id: 'u-alice', userName: 'alice', userAccessToken: 'token-must-not-leak', password: 'x' },
  ...over,
});

const tvRow = {
  id: 1,
  externalProviderId: 1396,
  title: 'Breaking Bad',
  posterPath: '/bb.jpg',
  releaseDate: '2008-01-20T00:00:00Z',
  childRequests: [
    {
      id: 40,
      requestedDate: '2026-12-23T20:07:00Z',
      approved: true,
      available: false,
      denied: null,
      requestedUser: { id: 'u-alice', userName: 'alice', userAccessToken: 'leak' },
      seasonRequests: [
        { seasonNumber: 1, episodes: [{ episodeNumber: 1, available: true }, { episodeNumber: 2, available: false }] },
      ],
    },
    {
      id: 41,
      requestedDate: '2026-12-23T20:08:00Z',
      approved: false,
      available: false,
      denied: null,
      requestedUser: { id: 'u-bob', userName: 'bob' },
      seasonRequests: [],
    },
  ],
};

describe('Ombi provider', () => {
  it('is not configured without a URL or a key and never calls out', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const noUrl = createOmbiClient({ baseUrl: '', apiKey: KEY, fetchImpl });
    const noKey = createOmbiClient({ baseUrl: BASE, apiKey: '', fetchImpl });
    expect(noUrl.isConfigured).toBe(false);
    expect(noKey.isConfigured).toBe(false);
    await expect(noUrl.listUsers()).rejects.toBeInstanceOf(OmbiError);
    expect(await noKey.health()).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sends UserName only on per-user calls; the directory, all-users list and cancel run as the admin principal', async () => {
    const { client, seen } = setup((url, init) => {
      if (url.pathname === '/api/v1/Identity/Users') return json(USERS);
      if (url.pathname === '/api/v1/Request/movie' && init.method === 'POST') {
        return json({ result: true, isError: false, requestId: 9 });
      }
      if (url.pathname === '/api/v1/Request/movie') return json([movieRow()]);
      if (url.pathname === '/api/v1/Request/tv') return json([]);
      if (url.pathname.startsWith('/api/v1/Request/movie/') && init.method === 'DELETE') return json({ result: true });
      if (url.pathname === '/api/v1/Status/info') return json('4.53.10');
      return json({}, 404);
    });
    await client.listUsers();
    await client.requestMovie('alice', 603);
    await client.listRequests('alice');
    await client.listRequests(null);
    await client.deleteRequest('movie', 7);
    expect(await client.health()).toBe(true);

    for (const call of seen) expect(call.headers['ApiKey']).toBe(KEY);
    const byPath = (method: string, path: string) => seen.filter((c) => c.method === method && c.path === path);
    expect(byPath('GET', '/api/v1/Identity/Users')[0]?.headers['UserName']).toBeUndefined();
    expect(byPath('POST', '/api/v1/Request/movie')[0]?.headers['UserName']).toBe('alice');
    const lists = byPath('GET', '/api/v1/Request/movie');
    expect(lists[0]?.headers['UserName']).toBe('alice');
    expect(lists[1]?.headers['UserName']).toBeUndefined();
    expect(byPath('DELETE', '/api/v1/Request/movie/7')[0]?.headers['UserName']).toBeUndefined();
    expect(byPath('GET', '/api/v1/Status/info')[0]?.headers['UserName']).toBeUndefined();
  });

  it('refuses redirects and surfaces upstream failures without the URL, the key or the body', async () => {
    const { client, fetchImpl } = setup(() => new Response('secret upstream body', { status: 500 }));
    const err = await client.listUsers().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OmbiError);
    const message = (err as OmbiError).message;
    expect(message).toContain('500');
    expect(message).not.toContain(KEY);
    expect(message).not.toContain('192.168.1.30');
    expect(message).not.toContain('secret upstream body');
    expect(fetchImpl.mock.calls[0]?.[1]?.redirect).toBe('manual');

    const redirect = setup(() => new Response(null, { status: 302, headers: { location: 'http://evil.example/' } }));
    await expect(redirect.client.listUsers()).rejects.toMatchObject({ status: 302 });

    const boom = createOmbiClient({
      baseUrl: BASE,
      apiKey: KEY,
      fetchImpl: async () => {
        throw new TypeError(`connect ECONNREFUSED ${BASE} with ${KEY}`);
      },
    });
    const netErr = (await boom.listUsers().catch((e: unknown) => e)) as OmbiError;
    expect(netErr.message).not.toContain(KEY);
    expect(netErr.message).not.toContain('192.168.1.30');
  });

  it('whitelists the user directory: no password, and admins are flagged', async () => {
    const { client } = setup(() => json(USERS));
    const users = await client.listUsers();
    expect(users.slice(0, 2)).toEqual([
      { id: 'u-admin', userName: 'Admin', alias: null, email: 'admin@example.com', userType: 2, providerUserId: '777', isAdmin: true },
      { id: 'u-alice', userName: 'alice', alias: null, email: 'alice@example.com', userType: 2, providerUserId: '1234', isAdmin: false },
    ]);
    expect(JSON.stringify(users)).not.toContain('must-never-leak');
  });

  it('caches the directory for a minute', async () => {
    let now = 1_000;
    const calls = vi.fn(() => json(USERS));
    const client = createOmbiClient({ baseUrl: BASE, apiKey: KEY, fetchImpl: async () => calls(), now: () => now });
    await client.listUsers();
    await client.listUsers();
    expect(calls).toHaveBeenCalledTimes(1);
    now += 61_000;
    await client.listUsers();
    expect(calls).toHaveBeenCalledTimes(2);
  });

  it('links a Plex user by Plex id and a Jellyfin user by Jellyfin id', async () => {
    const { client } = setup(() => json(USERS));
    const plex = await client.lookupUser(hlUser({ authProvider: 'plex', plexUserId: '1234', username: 'whatever' }));
    expect(plex).toMatchObject({ kind: 'linked', user: { id: 'u-alice', userName: 'alice' } });
    const jelly = await client.lookupUser(
      hlUser({
        authProvider: 'jellyfin',
        subject: 'jellyfin:server1:ab12cd34-0000-1111-2222-333344445555',
        username: 'someoneelse',
      }),
    );
    expect(jelly).toMatchObject({ kind: 'linked', user: { id: 'u-jelly' } });
  });

  it('never links across providers or by name: Jellyfin "bob" is not Plex "bob"', async () => {
    const { client } = setup(() => json(USERS));
    // Unknown Jellyfin id, same name as two Ombi users called bob.
    expect(
      await client.lookupUser(
        hlUser({ authProvider: 'jellyfin', subject: 'jellyfin:server1:99999999-0000-1111-2222-333344445555', username: 'bob' }),
      ),
    ).toEqual({ kind: 'missing' });
    // A Plex id that only exists as a Jellyfin-typed Ombi user does not match.
    expect(
      await client.lookupUser(hlUser({ authProvider: 'plex', plexUserId: 'AB12CD34-0000-1111-2222-333344445555', username: 'bob' })),
    ).toEqual({ kind: 'missing' });
    // The Jellyfin id must not match a Plex-typed Ombi user with the same id.
    expect(
      await client.lookupUser(hlUser({ authProvider: 'jellyfin', subject: 'jellyfin:s:1234', username: 'alice' })),
    ).toEqual({ kind: 'missing' });
  });

  it('links an Emby user by Emby id (type 3) and never across Emby, Jellyfin and Plex', async () => {
    const { client } = setup(() => json(USERS));
    const emby = await client.lookupUser(
      hlUser({ authProvider: 'emby', subject: 'emby:server1:ee11aa22bb33cc44dd55ee66ff778899', username: 'someoneelse' }),
    );
    expect(emby).toMatchObject({ kind: 'linked', user: { id: 'u-emby' } });
    // The same id as a Jellyfin or Plex sign-in must not match the Emby-typed Ombi user.
    expect(
      await client.lookupUser(
        hlUser({ authProvider: 'jellyfin', subject: 'jellyfin:s:ee11aa22bb33cc44dd55ee66ff778899', username: 'bob' }),
      ),
    ).toEqual({ kind: 'missing' });
    expect(
      await client.lookupUser(hlUser({ authProvider: 'plex', plexUserId: 'ee11aa22bb33cc44dd55ee66ff778899', username: 'bob' })),
    ).toEqual({ kind: 'missing' });
    // An Emby id that only exists on a Jellyfin-typed Ombi user, and a same-named Emby user, do not match.
    expect(
      await client.lookupUser(
        hlUser({ authProvider: 'emby', subject: 'emby:s:ab12cd34000011112222333344445555', username: 'bob' }),
      ),
    ).toEqual({ kind: 'missing' });
    expect(
      await client.lookupUser(hlUser({ authProvider: 'emby', subject: 'emby:s:00000000000000000000000000000000', username: 'bob' })),
    ).toEqual({ kind: 'missing' });
  });

  it('does not link OIDC or credential users by name or email', async () => {
    const { client } = setup(() => json(USERS));
    expect(
      await client.lookupUser(hlUser({ authProvider: 'oidc', subject: 'oidc:idp:dana', username: 'oidcdana', email: 'dana@example.com' })),
    ).toEqual({ kind: 'missing' });
    expect(await client.lookupUser(hlUser({ authProvider: 'credentials', username: 'alice' }))).toEqual({ kind: 'missing' });
  });

  it('keeps administrators for admins only', async () => {
    const { client } = setup(() => json(USERS));
    const asUser = hlUser({ authProvider: 'plex', plexUserId: '777' });
    expect(await client.lookupUser(asUser)).toEqual({ kind: 'admin_blocked' });
    expect((await client.lookupUser({ ...asUser, role: 'admin' })).kind).toBe('linked');
  });

  it('refuses a user name that cannot travel as a header', async () => {
    const { client, fetchImpl } = setup(() => json({ result: true }));
    await expect(client.requestMovie('bad\r\nX-Evil: 1', 603)).rejects.toBeInstanceOf(OmbiError);
    await expect(client.requestMovie('josé', 603)).rejects.toBeInstanceOf(OmbiError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('requests a movie by TMDb id and maps the outcomes', async () => {
    const replies = [
      { result: true, isError: false, requestId: 12 },
      { result: false, isError: true, errorCode: 'AlreadyRequested', errorMessage: '"The Matrix" has already been requested' },
      { result: false, isError: true, errorCode: 'MovieRequestQuotaExceeded', errorMessage: 'You have exceeded your Movie request quota!' },
      { result: false, isError: true, errorCode: 'NoPermissions', errorMessage: 'No permission\r\nline two' },
    ];
    const { client, seen } = setup(() => json(replies.shift()));
    expect(await client.requestMovie('alice', 603)).toEqual({ ok: true, requestId: 12 });
    expect(seen[0]?.body).toEqual({ theMovieDbId: 603, languageCode: 'en', is4kRequest: false });
    expect(await client.requestMovie('alice', 603)).toMatchObject({ ok: false, code: 'already_requested' });
    expect(await client.requestMovie('alice', 603)).toMatchObject({
      ok: false,
      code: 'quota_exceeded',
      message: 'You have exceeded your Movie request quota!',
    });
    const rejected = await client.requestMovie('alice', 603);
    expect(rejected).toEqual({ ok: false, code: 'rejected', message: 'No permission line two' });
  });

  it('requests all seasons directly and selected seasons with their episode lists', async () => {
    const { client, seen } = setup((url, init) => {
      if (url.pathname === '/api/v2/Search/tv/moviedb/1396') {
        return json({
          id: 1396,
          title: 'Breaking Bad',
          seasonRequests: [
            { seasonNumber: 1, episodes: [{ episodeNumber: 1 }, { episodeNumber: 2 }] },
            { seasonNumber: 2, episodes: [{ episodeNumber: 1 }] },
          ],
        });
      }
      if (url.pathname === '/api/v2/Requests/tv' && init.method === 'POST') {
        return json({ result: true, isError: false, requestId: 55 });
      }
      return json({}, 404);
    });
    expect(await client.requestTv('alice', 1396, 'all')).toEqual({ ok: true, requestId: 55 });
    expect(seen[0]?.body).toEqual({ theMovieDbId: 1396, languageCode: 'en', requestAll: true });

    expect(await client.requestTv('alice', 1396, [2])).toEqual({ ok: true, requestId: 55 });
    const post = seen.filter((c) => c.method === 'POST').at(-1);
    expect(post?.body).toEqual({
      theMovieDbId: 1396,
      languageCode: 'en',
      requestAll: false,
      firstSeason: false,
      latestSeason: false,
      seasons: [{ seasonNumber: 2, episodes: [{ episodeNumber: 1 }] }],
    });
    expect(await client.requestTv('alice', 1396, [9])).toMatchObject({ ok: false, code: 'rejected' });
  });

  it('lists only the asking user\'s requests even though Ombi returns everyone\'s, and flattens TV children', async () => {
    const { client } = setup((url) => {
      if (url.pathname === '/api/v1/Request/movie') {
        return json([
          movieRow(),
          movieRow({ id: 8, theMovieDbId: 604, title: 'Reloaded', requestedUser: { id: 'u-bob', userName: 'bob' } }),
        ]);
      }
      if (url.pathname === '/api/v1/Request/tv') return json([tvRow]);
      return json({}, 404);
    });
    const mine = await client.listRequests('alice');
    expect(mine.map((r) => [r.mediaType, r.id, r.ownerName])).toEqual([
      ['tv', 40, 'alice'],
      ['movie', 7, 'alice'],
    ]);
    const tv = mine[0];
    expect(tv).toMatchObject({ tmdbId: 1396, approved: true, available: false, partlyAvailable: true, seasons: [1] });
    expect(JSON.stringify(mine)).not.toContain('token-must-not-leak');

    const all = await client.listRequests(null);
    expect(all).toHaveLength(4);
    expect(all.map((r) => r.id).sort((a, b) => a - b)).toEqual([7, 8, 40, 41]);
    expect(all.map((r) => r.requestedAt)).toEqual([...all.map((r) => r.requestedAt)].sort().reverse());
  });

  it('cancels a movie by id and a show by child id', async () => {
    const { client, seen } = setup(() => json({ result: true }));
    await client.deleteRequest('movie', 7);
    await client.deleteRequest('tv', 40);
    expect(seen.map((c) => `${c.method} ${c.path}`)).toEqual([
      'DELETE /api/v1/Request/movie/7',
      'DELETE /api/v1/Request/tv/child/40',
    ]);
  });

  it('reads per-user limits', async () => {
    const { client, seen } = setup(() => json({ hasLimit: true, limit: 2, remaining: 1, nextRequest: '2026-12-27T00:00:00Z' }));
    expect(await client.remaining('alice', 'tv')).toEqual({ hasLimit: true, limit: 2, remaining: 1 });
    expect(seen[0]?.path).toBe('/api/v1/Request/tv/remaining');
    expect(seen[0]?.headers['UserName']).toBe('alice');
  });

  it('pages discovery in blocks of 20, strips the year off search hits, and skips music and people', async () => {
    const { client, seen } = setup((url) => {
      if (url.pathname.startsWith('/api/v2/Search/Movie/Popular/')) {
        return json([{ id: 603, title: 'The Matrix', overview: 'o', releaseDate: '1999-03-31T00:00:00Z', posterPath: '/p.jpg', voteAverage: 8.2, available: true }]);
      }
      if (url.pathname.startsWith('/api/v2/Search/multi/')) {
        return json([
          { id: '603', mediaType: 'movie', title: 'The Matrix (1999)', poster: '/p.jpg', overview: 'o' },
          { id: '711', mediaType: 'tv', title: 'Threat Matrix', poster: null, overview: '' },
          { id: '5', mediaType: 'music', title: 'Album', poster: null, overview: '' },
        ]);
      }
      return json({}, 404);
    });
    const page3 = await client.discover(null, { feed: 'movies', page: 3 });
    expect(seen[0]?.path).toBe('/api/v2/Search/Movie/Popular/40/20');
    expect(page3.items[0]).toMatchObject({
      id: 603,
      mediaType: 'movie',
      releaseDate: '1999-03-31',
      posterUrl: 'https://image.tmdb.org/t/p/w342/p.jpg',
      status: 'available',
    });
    expect(page3.hasMore).toBe(false);

    const found = await client.discover('alice', { feed: 'trending', query: 'matrix' });
    expect(found.items.map((i) => [i.mediaType, i.title, i.releaseDate])).toEqual([
      ['movie', 'The Matrix', '1999-01-01'],
      ['tv', 'Threat Matrix', null],
    ]);
    expect(seen.at(-1)?.body).toEqual({ movies: true, tvShows: true, music: false, people: false });
    const tvOnly = await client.discover(null, { feed: 'tv', query: 'matrix' });
    expect(tvOnly.items.length).toBe(2);
    expect(seen.at(-1)?.body).toEqual({ movies: false, tvShows: true, music: false, people: false });
    expect((await client.discover(null, { feed: 'upcoming_tv' })).items).toEqual([]);
  });

  it('maps TV detail with per-season availability', async () => {
    const { client } = setup(() =>
      json({
        id: 1396,
        title: 'Breaking Bad',
        tagline: 'Change the equation.',
        overview: 'o',
        firstAired: '2008-01-20',
        rating: '9',
        banner: '/b.jpg',
        genres: [{ id: 18, name: 'Drama' }],
        status: 'Ended',
        partlyAvailable: true,
        seasonRequests: [
          { seasonNumber: 1, episodes: [{ episodeNumber: 1, available: true }, { episodeNumber: 2, available: true }] },
          { seasonNumber: 2, episodes: [{ episodeNumber: 1, available: true }, { episodeNumber: 2, available: false }] },
          { seasonNumber: 3, episodes: [{ episodeNumber: 1, available: false }] },
        ],
        cast: [{ secret: 'dropped' }],
      }),
    );
    const detail = await client.getDetail(null, 'tv', 1396);
    expect(detail).toMatchObject({
      id: 1396,
      mediaType: 'tv',
      voteAverage: 9,
      genres: ['Drama'],
      status: 'partially_available',
      backdropUrl: 'https://image.tmdb.org/t/p/w780/b.jpg',
    });
    expect(detail?.seasons.map((s) => [s.seasonNumber, s.status])).toEqual([
      [1, 'available'],
      [2, 'partially_available'],
      [3, 'unknown'],
    ]);
  });

  it('returns null for a title Ombi does not know', async () => {
    const { client } = setup(() => new Response('', { status: 404 }));
    expect(await client.getDetail(null, 'movie', 1)).toBeNull();
  });

  it('rejects an unexpected payload shape', async () => {
    const { client } = setup(() => json({ not: 'an array' }));
    await expect(client.listUsers()).rejects.toThrow('unexpected payload');
  });
});
