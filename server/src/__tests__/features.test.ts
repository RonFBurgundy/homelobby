import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import {
  BookDiscoverResponseSchema,
  BookSearchResponseSchema,
  FeaturesResponseSchema,
  FEATURE_IDS,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import {
  createDefaultIntegrationRegistry,
  type IntegrationDescriptor,
} from '../integrations/index.js';
import type { BookDiscoverProvider } from '../providers/bookDiscover.js';
import type { BookMetadataProvider } from '../providers/types.js';
import { createSession, SESSION_COOKIE_NAME } from '../security/sessions.js';

const ALWAYS_ON = ['issues', 'status', 'upgrades'];
const BUILT_IN = Object.values(FEATURE_IDS).filter((id) => !ALWAYS_ON.includes(id));

describe('GET /api/features', () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  async function setup(
    env: Record<string, string>,
    extra: {
      readonly descriptors?: readonly IntegrationDescriptor[];
      readonly bookDiscover?: BookDiscoverProvider;
      readonly bookMetadata?: BookMetadataProvider;
    } = {},
  ): Promise<{ app: FastifyInstance; cookie: string }> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      PLEX_SERVER_URL: 'http://plex.test:32400',
      PLEX_SERVER_TOKEN: 'plex-token',
      ...env,
    });
    const db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-alice',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    const integrations = createDefaultIntegrationRegistry();
    for (const descriptor of extra.descriptors ?? []) integrations.register(descriptor);
    app = await buildApp({
      config,
      db,
      integrations,
      ...(extra.bookDiscover ? { bookDiscover: extra.bookDiscover } : {}),
      ...(extra.bookMetadata ? { bookMetadata: extra.bookMetadata } : {}),
      logger: false,
    });
    return { app, cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` };
  }

  async function availableIds(env: Record<string, string>): Promise<string[]> {
    const { app: server, cookie } = await setup(env);
    const res = await server.inject({ method: 'GET', url: '/api/features', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const body = FeaturesResponseSchema.parse(res.json());
    await server.close();
    app = undefined;
    return body.features.filter((f) => f.available).map((f) => f.id).sort();
  }

  it('requires a session', async () => {
    const { app: server } = await setup({});
    const res = await server.inject({ method: 'GET', url: '/api/features' });
    expect(res.statusCode).toBe(401);
  });

  it('reports every built-in feature unavailable with only Plex configured', async () => {
    const { app: server, cookie } = await setup({});
    const res = await server.inject({ method: 'GET', url: '/api/features', headers: { cookie } });
    const body = FeaturesResponseSchema.parse(res.json());
    for (const id of BUILT_IN) {
      expect(body.features.find((f) => f.id === id)).toEqual({ id, available: false });
    }
    expect(body.features.filter((f) => f.available).map((f) => f.id).sort()).toEqual(ALWAYS_ON);
  });

  it.each([
    ['Seerr', { SEERR_URL: 'http://seerr.test', SEERR_API_KEY: 'k' }, ['movies_tv']],
    [
      'TrackSeerr',
      {
        TRACKSEERR_URL: 'http://trackseerr.test',
        TRACKSEERR_API_KEY: 'k',
        TRACKSEERR_INTERNAL_SECRET: 's',
      },
      ['music'],
    ],
    [
      'Calibre-Web',
      {
        CALIBRE_WEB_URL: 'http://calibre.test',
        CALIBRE_WEB_USERNAME: 'u',
        CALIBRE_WEB_PASSWORD: 'p',
      },
      ['books'],
    ],
    [
      'Audiobookshelf',
      { AUDIOBOOKSHELF_URL: 'http://abs.test', AUDIOBOOKSHELF_API_KEY: 'k' },
      ['audiobooks'],
    ],
    ['Shelfmark', { SHELFMARK_URL: 'http://shelfmark.test' }, ['audiobooks', 'books']],
    ['Tautulli', { TAUTULLI_URL: 'http://tautulli.test', TAUTULLI_API_KEY: 'k' }, ['stats']],
    ['Tautulli URL only', { TAUTULLI_URL: 'http://tautulli.test' }, []],
    ['Hardcover token alone', { HARDCOVER_API_TOKEN: 'hc-token' }, []],
  ])('%s enables exactly its features', async (_name, env, expected) => {
    expect(await availableIds(env)).toEqual([...expected, ...ALWAYS_ON].sort());
  });

  it('reports e-reader delivery from the mailer', async () => {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const db = openDatabase(':memory:');
    const user = upsertUser(db, {
      plexUserId: 'plex-bob',
      username: 'bob',
      email: 'bob@example.com',
      thumb: null,
      role: 'user',
    });
    const session = createSession(db, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
    app = await buildApp({
      config,
      db,
      smtpMailer: {
        isConfigured: true,
        sendBookAttachment: async () => undefined,
        sendText: async () => undefined,
      },
      logger: false,
    });
    const res = await app.inject({
      method: 'GET',
      url: '/api/features',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}` },
    });
    const body = FeaturesResponseSchema.parse(res.json());
    expect(body.features.find((f) => f.id === 'ereader_delivery')?.available).toBe(true);
  });

  it('hides book discovery and search without calling providers when no book service is set', async () => {
    const getDiscoverRows = vi.fn();
    const search = vi.fn();
    const { app: server, cookie } = await setup(
      { HARDCOVER_API_TOKEN: 'hc-token' },
      {
        bookDiscover: { getDiscoverRows } as unknown as BookDiscoverProvider,
        bookMetadata: { search } as unknown as BookMetadataProvider,
      },
    );
    const discover = await server.inject({
      method: 'GET',
      url: '/api/requests/books/discover',
      headers: { cookie },
    });
    expect(discover.statusCode).toBe(200);
    expect(BookDiscoverResponseSchema.parse(discover.json())).toEqual({
      configured: false,
      provider: 'openlibrary',
      canRequest: false,
      rows: [],
      audiobookRows: [],
    });
    const found = await server.inject({
      method: 'GET',
      url: '/api/requests/books/search?q=dune',
      headers: { cookie },
    });
    expect(found.statusCode).toBe(200);
    const body = BookSearchResponseSchema.parse(found.json());
    expect(body.results).toEqual([]);
    expect(body.configured).toBe(false);
    expect(getDiscoverRows).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });

  it('lists a feature contributed by a fake descriptor and lets another enable books', async () => {
    const fakeComics: IntegrationDescriptor = {
      slug: 'fake-comics',
      name: 'Fake Comics',
      description: 'Test integration',
      categories: ['books'],
      icon: 'book',
      envKeys: [],
      capabilities: [],
      features: [{ id: 'comics', isConfigured: () => true }],
      create: () => ({}),
    };
    const fakeBooks: IntegrationDescriptor = {
      ...fakeComics,
      slug: 'fake-books',
      name: 'Fake Books',
      features: [{ id: 'books', isConfigured: () => true }],
    };
    const getDiscoverRows = vi.fn().mockResolvedValue({
      configured: true,
      provider: 'openlibrary',
      canRequest: false,
      rows: [],
      audiobookRows: [],
    });
    const { app: server, cookie } = await setup(
      {},
      {
        descriptors: [fakeComics, fakeBooks],
        bookDiscover: { getDiscoverRows } as unknown as BookDiscoverProvider,
      },
    );
    const res = await server.inject({ method: 'GET', url: '/api/features', headers: { cookie } });
    const features = FeaturesResponseSchema.parse(res.json()).features;
    expect(features.find((f) => f.id === 'comics')).toEqual({ id: 'comics', available: true });
    expect(features.find((f) => f.id === 'books')).toEqual({ id: 'books', available: true });
    expect(features.filter((f) => f.id === 'books')).toHaveLength(1);
    const discover = await server.inject({
      method: 'GET',
      url: '/api/requests/books/discover',
      headers: { cookie },
    });
    expect(discover.statusCode).toBe(200);
    expect(getDiscoverRows).toHaveBeenCalledTimes(1);
  });

  it('never returns configured URLs or keys', async () => {
    const env = {
      SEERR_URL: 'http://seerr.secret-host.test',
      SEERR_API_KEY: 'seerr-key-123',
      TAUTULLI_URL: 'http://tautulli.secret-host.test',
      TAUTULLI_API_KEY: 'tautulli-key-456',
      SHELFMARK_URL: 'http://shelfmark.secret-host.test',
      HARDCOVER_API_TOKEN: 'hardcover-token-789',
    };
    const { app: server, cookie } = await setup(env);
    const res = await server.inject({ method: 'GET', url: '/api/features', headers: { cookie } });
    for (const value of Object.values(env)) expect(res.body).not.toContain(value);
    expect(res.body).not.toContain('secret-host');
    expect(res.body).not.toMatch(/SEERR|TAUTULLI|SHELFMARK|HARDCOVER/);
  });
});
