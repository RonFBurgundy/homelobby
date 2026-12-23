import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type { CollectionGapsResponse, SeriesGap } from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import {
  createDefaultIntegrationRegistry,
  createIntegrationRegistry,
  type CoreServices,
  type IntegrationDescriptor,
} from '../integrations/index.js';
import { createBookMetadataClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  CollectionGapUnavailableError,
  createCollectionGapSourceRegistry,
  createCollectionGapsService,
  type CollectionGapListing,
  type CollectionGapSource,
} from '../services/collectionGaps/index.js';
import { createShelfmarkGapSource } from '../services/collectionGaps/sources/shelfmark.js';
import { describeShelfmarkHealth } from '../providers/shelfmarkHealth.js';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A trimmed, redacted copy of what Shelfmark 1.9.0 answers on GET /api/admin/series-gaps. */
const SHELFMARK_REPORT = {
  formats: ['ebook', 'audiobook'],
  generated_at: '2026-12-23T22:12:52+00:00',
  pending: 1,
  series: [
    {
      author: 'Sarah J. Maas',
      formats: {
        audiobook: { collected: true, missing: 2, owned: 1, requested: 0 },
        ebook: { collected: true, missing: 1, owned: 2, requested: 1 },
      },
      hardcover: { author: 'Sarah J. Maas', id: 1275, name: 'A Court of Thorns and Roses' },
      key: 'court of thorns and roses',
      message: null,
      name: 'A Court of Thorns and Roses',
      secretField: 'must not leak',
      status: 'ok',
      volumes: [
        { position: 1.0, provider_id: '428290', statuses: { audiobook: 'owned', ebook: 'owned' }, title: 'A Court of Thorns and Roses', year: 2015 },
        { position: 1.1, provider_id: '1672363', statuses: { audiobook: 'missing', ebook: 'requested' }, title: 'Dramatized Adaptation, Part 1', year: 2022 },
        { position: 2.0, provider_id: '428929', statuses: { audiobook: 'missing', ebook: 'collection' }, title: 'A Court of Mist and Fury', year: 2016 },
      ],
    },
    {
      author: 'Isaac Asimov',
      formats: { audiobook: { collected: false, missing: 0, owned: 0, requested: 0 }, ebook: { collected: true, missing: 0, owned: 0, requested: 0 } },
      hardcover: null,
      key: '10 foundation',
      message: 'Not found on Hardcover',
      name: '10 Foundation',
      status: 'unresolved',
      volumes: [],
    },
    { author: null, formats: {}, hardcover: null, key: 'later', message: null, name: 'Later', status: 'pending', volumes: [] },
  ],
};

describe('Shelfmark collection gap source', () => {
  const make = (fetchImpl: typeof fetch) =>
    createShelfmarkGapSource({ baseUrl: 'http://192.168.1.10:8084', apiKey: 'sm-secret-key', fetchImpl });

  it('maps the 1.9 payload per collected format and whitelists fields', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => json(SHELFMARK_REPORT));
    const listing = await make(fetchImpl).list({});
    expect(listing.pending).toBe(1);
    expect(listing.generatedAt).toBe('2026-12-23T22:12:52+00:00');
    expect(JSON.stringify(listing)).not.toContain('must not leak');
    expect(listing.gaps).toHaveLength(2);
    const audio = listing.gaps.find((g) => g.contentType === 'audiobook');
    expect(audio).toMatchObject({
      sourceId: 'shelfmark',
      seriesId: 'court of thorns and roses',
      seriesName: 'A Court of Thorns and Roses',
      author: 'Sarah J. Maas',
      owned: [{ position: 1, title: 'A Court of Thorns and Roses' }],
    });
    expect(audio?.missing.map((m) => [m.providerId, m.requested, m.provider])).toEqual([
      ['1672363', false, 'hardcover'],
      ['428929', false, 'hardcover'],
    ]);
    const ebook = listing.gaps.find((g) => g.contentType === 'ebook');
    // "collection" counts as owned; a requested volume is listed as already requested.
    expect(ebook?.owned.map((o) => o.position)).toEqual([1, 2]);
    expect(ebook?.missing).toEqual([
      expect.objectContaining({ providerId: '1672363', requested: true, position: 1.1, year: 2022 }),
    ]);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(String(url)).toBe('http://192.168.1.10:8084/api/admin/series-gaps');
    expect((init?.headers as Record<string, string>)['X-Api-Key']).toBe('sm-secret-key');
    expect(init?.method).toBe('GET');
  });

  it('only sends refresh=1 when asked', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => json(SHELFMARK_REPORT));
    await make(fetchImpl).list({ refresh: true });
    expect(String(fetchImpl.mock.calls[0]?.[0])).toContain('?refresh=1');
  });

  it('says it needs Shelfmark 1.9 on a 404', async () => {
    const source = make(async () => new Response('nope', { status: 404 }));
    await expect(source.list({})).rejects.toMatchObject({
      name: 'CollectionGapUnavailableError',
      reason: expect.stringContaining('1.9'),
    });
  });

  it('explains a missing Hardcover token without echoing upstream text', async () => {
    const source = make(async () => json({ error: 'Hardcover is not configured: set a Hardcover API token first /srv/x' }, 503));
    const err = await source.list({}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CollectionGapUnavailableError);
    expect((err as CollectionGapUnavailableError).reason).toContain('Hardcover token');
    expect((err as CollectionGapUnavailableError).reason).not.toContain('/srv');
  });

  it('reports a rejected key, a library error and an unreachable host', async () => {
    await expect(make(async () => new Response('', { status: 403 })).list({})).rejects.toMatchObject({
      reason: expect.stringContaining('admin key'),
    });
    await expect(make(async () => json({ error: 'A library could not be read' }, 503)).list({})).rejects.toMatchObject({
      reason: expect.stringContaining('libraries'),
    });
    await expect(
      make(async () => {
        throw new Error('connect ECONNREFUSED sm-secret-key');
      }).list({}),
    ).rejects.toMatchObject({ reason: expect.not.stringContaining('sm-secret-key') });
  });

  it('is not configured without a URL', () => {
    expect(createShelfmarkGapSource({ baseUrl: ' ', apiKey: '' }).isConfigured()).toBe(false);
  });
});

function fakeSource(id: string, list: () => Promise<CollectionGapListing>): CollectionGapSource & { calls: boolean[] } {
  const calls: boolean[] = [];
  return {
    id,
    label: id,
    isConfigured: () => true,
    calls,
    list: async (opts) => {
      calls.push(opts.refresh === true);
      return list();
    },
  };
}

const gap = (over: Partial<SeriesGap> & Pick<SeriesGap, 'contentType'>): SeriesGap => ({
  sourceId: 'fake',
  seriesId: `s-${over.contentType}`,
  seriesName: 'Fake Saga',
  author: 'A. Writer',
  owned: [{ position: 1, title: 'One' }],
  missing: [
    { position: 2, title: 'Two', providerId: `p2-${over.contentType}`, provider: 'hardcover', contentType: over.contentType, year: 2020, requested: false },
  ],
  ...over,
});

const listing = (gaps: SeriesGap[], pending = 0): CollectionGapListing => ({
  gaps,
  pending,
  generatedAt: '2026-12-23T00:00:00+00:00',
});

describe('collection gaps service', () => {
  const user = { id: 1, role: 'user' } as never;

  it('answers loading first, then from the cache without asking the source again', async () => {
    const source = fakeSource('fake', async () => listing([gap({ contentType: 'ebook' })]));
    const svc = createCollectionGapsService({
      sources: createCollectionGapSourceRegistry([source]),
      canSee: () => true,
      requestedIds: () => new Set(),
      logger: { warn: vi.fn() },
    });
    expect(svc.get(user).sources[0]?.state).toBe('loading');
    await vi.waitFor(() => expect(svc.get(user).sources[0]?.state).toBe('ready'));
    const calls = source.calls.length;
    expect(svc.get(user).series).toHaveLength(1);
    svc.get(user);
    expect(source.calls).toHaveLength(calls);
  });

  it('rebuilds after the TTL and keeps serving the stale report meanwhile', async () => {
    let now = 1_000;
    const source = fakeSource('fake', async () => listing([gap({ contentType: 'ebook' })]));
    const svc = createCollectionGapsService({
      sources: createCollectionGapSourceRegistry([source]),
      canSee: () => true,
      requestedIds: () => new Set(),
      logger: { warn: vi.fn() },
      now: () => now,
    });
    svc.get(user);
    await vi.waitFor(() => expect(svc.get(user).series).toHaveLength(1));
    const before = source.calls.length;
    now += 31 * 60_000;
    expect(svc.get(user).series).toHaveLength(1);
    await vi.waitFor(() => expect(source.calls.length).toBe(before + 1));
  });

  it('surfaces an unavailable reason and does not hammer a failing source', async () => {
    const source = fakeSource('fake', async () => {
      throw new CollectionGapUnavailableError('Needs a newer version.');
    });
    const svc = createCollectionGapsService({
      sources: createCollectionGapSourceRegistry([source]),
      canSee: () => true,
      requestedIds: () => new Set(),
      logger: { warn: vi.fn() },
    });
    svc.get(user);
    await vi.waitFor(() => expect(svc.get(user).sources[0]).toMatchObject({ state: 'unavailable', reason: 'Needs a newer version.' }));
    const calls = source.calls.length;
    svc.get(user);
    svc.get(user);
    expect(source.calls).toHaveLength(calls);
  });

  it('logs an unexpected failure and shows a generic reason', async () => {
    const warn = vi.fn();
    const source = fakeSource('fake', async () => {
      throw new Error('bad payload');
    });
    const svc = createCollectionGapsService({
      sources: createCollectionGapSourceRegistry([source]),
      canSee: () => true,
      requestedIds: () => new Set(),
      logger: { warn },
    });
    svc.get(user);
    await vi.waitFor(() => expect(svc.get(user).sources[0]?.state).toBe('unavailable'));
    expect(svc.get(user).sources[0]?.reason).not.toContain('bad payload');
    expect(warn).toHaveBeenCalled();
  });
});


describe('series gaps routes', () => {
  let db: Database.Database | undefined;
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    db?.close();
    db = undefined;
  });

  async function setup(
    sources: CollectionGapSource[],
    quotaEnv: Record<string, string> = {},
  ) {
    const sink: { core?: CoreServices } = {};
    const capture: IntegrationDescriptor = {
      slug: 'capture',
      name: 'Capture',
      description: 'test capture',
      categories: ['utilities'],
      icon: 'sparkles',
      envKeys: [],
      capabilities: [],
      register: {
        watchers: (_registry, { core }) => {
          sink.core = core;
        },
      },
      create: () => ({}),
    };
    // The built-in Shelfmark adapter is left out so no test reaches a real network.
    const base = createDefaultIntegrationRegistry()
      .list()
      .map((d) => (d.slug === 'shelfmark' ? { ...d, register: undefined } : d));
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      SHELFMARK_URL: 'http://192.168.1.10:8084',
      SHELFMARK_API_KEY: 'k',
    });
    db = openDatabase(':memory:');
    const mkUser = (name: string, role: 'user' | 'admin') => {
      const u = upsertUser(db as Database.Database, {
        plexUserId: `${name}-id`,
        username: name,
        email: null,
        thumb: null,
        role,
      });
      const s = createSession(db as Database.Database, { userId: u.id, ttlDays: 7 }, config.sessionSecret);
      return {
        user: u,
        headers: { cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}`, [CSRF_HEADER_NAME]: s.csrfToken },
        cookieOnly: { cookie: `${SESSION_COOKIE_NAME}=${s.rawToken}` },
      };
    };
    const shelfmarkFetch = vi.fn<typeof fetch>(async () => json({ id: 5 }));
    app = await buildApp({
      config,
      db,
      logger: false,
      integrations: createIntegrationRegistry([...base, capture]),
      bookMetadata: createBookMetadataClient({ config, fetchImpl: shelfmarkFetch }),
      extraCollectionGapSources: sources,
      quotaEnv,
    });
    return { app, db, sink, shelfmarkFetch, reader: mkUser('reader', 'user'), admin: mkUser('boss', 'admin') };
  }

  const getGaps = async (server: FastifyInstance, headers: Record<string, string>): Promise<CollectionGapsResponse> =>
    (await server.inject({ method: 'GET', url: '/api/library/series-gaps', headers })).json() as CollectionGapsResponse;

  const twoFormats = () =>
    listing([gap({ contentType: 'ebook' }), gap({ contentType: 'audiobook' })]);

  it('requires sign-in', async () => {
    const { app: server } = await setup([fakeSource('fake', async () => twoFormats())]);
    expect((await server.inject({ method: 'GET', url: '/api/library/series-gaps' })).statusCode).toBe(401);
  });

  it('lists gaps from a fake second source end to end, only for formats the viewer may use', async () => {
    const second = fakeSource('second', async () =>
      listing([{ ...gap({ contentType: 'ebook' }), sourceId: 'second', seriesId: 'other', seriesName: 'Other Saga' }]),
    );
    const { app: server, sink, reader } = await setup([fakeSource('fake', async () => twoFormats()), second]);
    await getGaps(server, reader.headers);
    await vi.waitFor(async () => {
      expect((await getGaps(server, reader.headers)).sources.every((s) => s.state === 'ready')).toBe(true);
    });
    const all = await getGaps(server, reader.headers);
    expect(all.sources.map((s) => s.id).sort()).toEqual(['fake', 'second']);
    expect(all.series.map((s) => `${s.sourceId}:${s.contentType}`).sort()).toEqual([
      'fake:audiobook',
      'fake:ebook',
      'second:ebook',
    ]);
    sink.core?.features.setEnabled('audiobooks', false);
    const filtered = await getGaps(server, reader.headers);
    expect(filtered.series.every((s) => s.contentType === 'ebook')).toBe(true);
    expect(filtered.series).toHaveLength(2);
  });

  it('refresh is admin-only, needs CSRF, rebuilds once and is rate limited', async () => {
    const source = fakeSource('fake', async () => twoFormats());
    const { app: server, reader, admin } = await setup([source]);
    const url = '/api/library/series-gaps/refresh';
    expect((await server.inject({ method: 'POST', url, headers: reader.headers })).statusCode).toBe(403);
    expect((await server.inject({ method: 'POST', url, headers: admin.cookieOnly })).statusCode).toBe(403);
    const ok = await server.inject({ method: 'POST', url, headers: admin.headers });
    expect(ok.statusCode).toBe(202);
    await vi.waitFor(() => expect(source.calls).toContain(true));
    const codes: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      codes.push((await server.inject({ method: 'POST', url, headers: admin.headers })).statusCode);
    }
    expect(codes).toContain(429);
  });

  it('requesting a missing volume uses the normal request route: quota, attribution, requested flag', async () => {
    const source = fakeSource('fake', async () => listing([gap({ contentType: 'ebook' })]));
    const { app: server, db: database, shelfmarkFetch, reader } = await setup([source], {
      REQUEST_LIMIT_BOOKS_EBOOK: '1',
    });
    await getGaps(server, reader.headers);
    await vi.waitFor(async () => expect((await getGaps(server, reader.headers)).series).toHaveLength(1));
    const volume = (await getGaps(server, reader.headers)).series[0]?.missing[0];
    expect(volume?.requested).toBe(false);
    const body = {
      kind: volume?.contentType,
      externalId: volume?.providerId,
      provider: volume?.provider,
      title: volume?.title,
      authors: ['A. Writer'],
      seriesName: 'Fake Saga',
      seriesPosition: volume?.position,
    };
    const first = await server.inject({ method: 'POST', url: '/api/requests/books', headers: reader.headers, payload: body });
    expect(first.statusCode).toBe(201);
    const row = database.prepare('SELECT user_id, external_id, kind FROM book_requests').get();
    expect(row).toEqual({ user_id: reader.user.id, external_id: volume?.providerId, kind: 'ebook' });
    const second = await server.inject({
      method: 'POST',
      url: '/api/requests/books',
      headers: reader.headers,
      payload: { ...body, externalId: 'another', title: 'Three' },
    });
    expect(second.statusCode).toBe(429);
    const after = (await getGaps(server, reader.headers)).series[0]?.missing[0];
    expect(after?.requested).toBe(true);
    expect(shelfmarkFetch.mock.calls.every(([u]) => !String(u).includes('series-gaps'))).toBe(true);
  });
});

describe('Shelfmark scheduler health line', () => {
  it('shows a running scheduler as good', () => {
    expect(
      describeShelfmarkHealth({ status: 'ok', scheduler: { enabled: true, healthy: true, seconds_since_last_cycle: 35 } }),
    ).toEqual([{ label: 'Hardcover sync scheduler', value: 'Running (last cycle just now)', tone: 'good' }]);
  });

  it('warns when Shelfmark reports it unhealthy, with the age', () => {
    const [line] = describeShelfmarkHealth({ scheduler: { enabled: true, healthy: false, seconds_since_last_cycle: 7200 * 4 } });
    expect(line).toMatchObject({ tone: 'warn', value: 'Stale or failing (last cycle 8h ago)' });
    const [never] = describeShelfmarkHealth({ scheduler: { enabled: true, healthy: false, seconds_since_last_cycle: null } });
    expect(never?.value).toContain('no cycle has finished yet');
  });

  it('reports a disabled scheduler as off', () => {
    expect(describeShelfmarkHealth({ scheduler: { enabled: false, healthy: true, seconds_since_last_cycle: null } })[0]).toMatchObject({
      value: 'Off',
      tone: 'neutral',
    });
  });

  it('hides the line for an older Shelfmark or junk', () => {
    expect(describeShelfmarkHealth({ status: 'ok', coordinator: 'running' })).toEqual([]);
    expect(describeShelfmarkHealth(null)).toEqual([]);
    expect(describeShelfmarkHealth({ scheduler: { enabled: 'yes' } })).toEqual([]);
  });
});
