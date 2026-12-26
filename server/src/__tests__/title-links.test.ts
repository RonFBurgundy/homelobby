import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  TitleLinkResolveResponseSchema,
  type CreateServiceRequest,
  type TitleLinkResolveResponse,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createService } from '../db/services.js';
import { replaceUserDeniedFeatures } from '../db/featureAccess.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  audiobookshelfTitleLinkAdapter,
  calibreWebTitleLinkAdapter,
  createTitleLinkRegistry,
  embyTitleLinkAdapter,
  jellyfinTitleLinkAdapter,
  kavitaTitleLinkAdapter,
  komgaTitleLinkAdapter,
  navidromeTitleLinkAdapter,
  ombiTitleLinkAdapter,
  seerrTitleLinkAdapter,
  type TitleLinkAdapter,
} from '../services/titleLinks/index.js';

interface Who {
  readonly cookie: string;
  readonly csrf: string;
  readonly subject: string;
}

let apps: FastifyInstance[] = [];
afterEach(async () => {
  for (const app of apps) await app.close();
  apps = [];
});

function who(db: Database.Database, secret: string, id: string, role: 'admin' | 'user'): Who {
  const user = upsertUser(db, {
    plexUserId: id,
    username: id,
    email: `${id}@example.com`,
    thumb: null,
    role,
  });
  const session = createSession(db, { userId: user.id, ttlDays: 7 }, secret);
  return {
    cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
    csrf: session.csrfToken,
    subject: user.subject ?? `plex:${id}`,
  };
}

function seedService(
  db: Database.Database,
  overrides: Partial<CreateServiceRequest> & Pick<CreateServiceRequest, 'slug' | 'name' | 'launchUrl'>,
): void {
  createService(db, {
    description: `${overrides.name} test service`,
    category: 'media',
    categories: ['media'],
    actionLabel: 'Open',
    extraLinks: [],
    appLinks: [],
    healthProbeUrl: null,
    icon: 'globe',
    visibility: 'all_users',
    allowedSubjects: [],
    sortOrder: 100,
    enabled: true,
    launchLinkVisibility: 'auto',
    ...overrides,
  });
}

async function setup(
  extra: Partial<Parameters<typeof buildApp>[0]> = {},
  env: Record<string, string> = {},
) {
  const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false', ...env });
  const db = openDatabase(':memory:');
  const alice = who(db, config.sessionSecret, 'alice', 'user');
  const bob = who(db, config.sessionSecret, 'bob', 'user');
  const admin = who(db, config.sessionSecret, 'root', 'admin');
  const app = await buildApp({
    config,
    db,
    logger: false,
    startBackgroundWorkers: false,
    ...extra,
  });
  apps.push(app);
  return { app, db, alice, bob, admin };
}

type Harness = Awaited<ReturnType<typeof setup>>;

function postResolve(h: Harness, payload: unknown, w?: Who) {
  return h.app.inject({
    method: 'POST',
    url: '/api/title-links/resolve',
    headers: {
      ...(w ? { cookie: w.cookie, [CSRF_HEADER_NAME]: w.csrf } : {}),
    },
    payload: payload as object,
  });
}

describe('title link adapters (URL shapes)', () => {
  it('builds Jellyfin and Emby deep links and preserves reverse-proxy subpaths', () => {
    const jfBase = new URL('https://media.example.com/jellyfin/');
    expect(jellyfinTitleLinkAdapter.build('movie', 'abc123def', jfBase)?.toString()).toBe(
      'https://media.example.com/jellyfin/web/#/details?id=abc123def',
    );
    expect(jellyfinTitleLinkAdapter.build('movie', 'bad/id', jfBase)).toBeNull();
    expect(jellyfinTitleLinkAdapter.label('Jellyfin')).toBe('Open in Jellyfin');

    const embyBase = new URL('https://emby.example.com');
    expect(embyTitleLinkAdapter.build('tv', '98765', embyBase)?.toString()).toBe(
      'https://emby.example.com/web/#/details?id=98765',
    );
    expect(embyTitleLinkAdapter.label('Emby')).toBe('Open in Emby');
  });

  it('builds Audiobookshelf deep links for audiobooks and podcasts', () => {
    const base = new URL('https://abs.example.com');
    expect(audiobookshelfTitleLinkAdapter.build('audiobook', 'li_abc123', base)?.toString()).toBe(
      'https://abs.example.com/item/li_abc123',
    );
    expect(audiobookshelfTitleLinkAdapter.build('podcast', 'li_pod99', base)?.toString()).toBe(
      'https://abs.example.com/item/li_pod99',
    );
    expect(audiobookshelfTitleLinkAdapter.build('audiobook', '../escape', base)).toBeNull();
  });

  it('builds Calibre-Web deep links for numeric book ids only', () => {
    const base = new URL('https://books.example.com');
    expect(calibreWebTitleLinkAdapter.build('book', '42', base)?.toString()).toBe(
      'https://books.example.com/book/42',
    );
    expect(calibreWebTitleLinkAdapter.build('ebook', '0', base)).toBeNull();
    expect(calibreWebTitleLinkAdapter.build('ebook', 'not-a-number', base)).toBeNull();
  });

  it('builds Komga series deep links', () => {
    const base = new URL('https://komga.example.com');
    expect(komgaTitleLinkAdapter.build('comic', '0AX9B2C3D4', base)?.toString()).toBe(
      'https://komga.example.com/series/0AX9B2C3D4',
    );
    expect(komgaTitleLinkAdapter.build('series', 'bad/path', base)).toBeNull();
  });

  it('builds Kavita series deep links when libraryId and seriesId are both supplied', () => {
    const base = new URL('https://kavita.example.com');
    expect(kavitaTitleLinkAdapter.build('comic', '3/142', base)?.toString()).toBe(
      'https://kavita.example.com/library/3/series/142',
    );
    expect(kavitaTitleLinkAdapter.build('series', '3:142', base)?.toString()).toBe(
      'https://kavita.example.com/library/3/series/142',
    );
    expect(kavitaTitleLinkAdapter.build('series', '142', base)).toBeNull();
    expect(kavitaTitleLinkAdapter.build('series', 'a/b', base)).toBeNull();
  });

  it('builds Navidrome album and artist deep links', () => {
    const base = new URL('https://music.example.com');
    expect(navidromeTitleLinkAdapter.build('album', 'alb-123', base)?.toString()).toBe(
      'https://music.example.com/app/#/album/alb-123',
    );
    expect(navidromeTitleLinkAdapter.build('artist', 'art-456', base)?.toString()).toBe(
      'https://music.example.com/app/#/artist/art-456',
    );
    expect(navidromeTitleLinkAdapter.build('track', 'trk-1', base)).toBeNull();
  });

  it('builds Seerr movie and tv deep links labelled Open in Seerr', () => {
    const base = new URL('https://requests.example.com');
    expect(seerrTitleLinkAdapter.build('movie', '550', base)?.toString()).toBe(
      'https://requests.example.com/movie/550',
    );
    expect(seerrTitleLinkAdapter.build('tv', '1399', base)?.toString()).toBe(
      'https://requests.example.com/tv/1399',
    );
    expect(seerrTitleLinkAdapter.build('movie', 'abc', base)).toBeNull();
    expect(seerrTitleLinkAdapter.label('Seerr')).toBe('Open in Seerr');
  });

  it('builds Ombi movie deep links and rejects unsupported kinds', () => {
    const base = new URL('https://ombi.example.com');
    expect(ombiTitleLinkAdapter.build('movie', '550', base)?.toString()).toBe(
      'https://ombi.example.com/details/movie/550',
    );
    expect(ombiTitleLinkAdapter.build('tv', '1399', base)).toBeNull();
  });
});

describe('title link registry safety guards', () => {
  it('rejects adapter output with non-http scheme, embedded credentials, or blocked metadata IP', () => {
    const db = openDatabase(':memory:');
    const admin = upsertUser(db, {
      plexUserId: 'root',
      username: 'root',
      email: 'root@example.com',
      thumb: null,
      role: 'admin',
    });
    seedService(db, {
      slug: 'unsafe-app',
      name: 'Unsafe App',
      launchUrl: 'https://safe.example.com',
    });

    const badAdapter: TitleLinkAdapter = {
      id: 'unsafe-app',
      serviceSlugs: ['unsafe-app'],
      kinds: ['js', 'creds', 'meta'],
      build(kind) {
        if (kind === 'js') return new URL('javascript:alert(1)');
        if (kind === 'creds') return new URL('https://user:pass@safe.example.com/item/1');
        return new URL('http://169.254.169.254/latest/meta-data');
      },
      label: (name) => `Open in ${name}`,
    };

    const registry = createTitleLinkRegistry([badAdapter]);
    const results = registry.resolveMany(
      [
        { integration: 'unsafe-app', kind: 'js', id: '1' },
        { integration: 'unsafe-app', kind: 'creds', id: '2' },
        { integration: 'unsafe-app', kind: 'meta', id: '3' },
      ],
      { db, viewer: admin },
    );

    expect(results).toEqual([
      { integration: 'unsafe-app', kind: 'js', id: '1', url: null, label: null },
      { integration: 'unsafe-app', kind: 'creds', id: '2', url: null, label: null },
      { integration: 'unsafe-app', kind: 'meta', id: '3', url: null, label: null },
    ]);
    db.close();
  });
});

describe('POST /api/title-links/resolve', () => {
  it('requires authentication and validates request body', async () => {
    const h = await setup();

    expect((await postResolve(h, { targets: [] })).statusCode).toBe(401);

    const badPayloads: unknown[] = [
      {},
      { targets: 'not-an-array' },
      { targets: [{ integration: '', kind: 'movie', id: '1' }] },
      { targets: [{ integration: 'jellyfin', kind: 'movie', id: '1', extra: true }] },
      { targets: [], unexpected: true },
      {
        targets: Array.from({ length: 101 }, (_, i) => ({
          integration: 'jellyfin',
          kind: 'movie',
          id: String(i + 1),
        })),
      },
    ];
    for (const payload of badPayloads) {
      expect((await postResolve(h, payload, h.alice)).statusCode).toBe(400);
    }

    const empty = await postResolve(h, { targets: [] }, h.alice);
    expect(empty.statusCode).toBe(200);
    expect(TitleLinkResolveResponseSchema.parse(empty.json())).toEqual({ links: [] });
  });

  it('hides LAN base URLs from non-admins while returning them to admins, and honors shown visibility', async () => {
    const h = await setup();
    seedService(h.db, {
      slug: 'jellyfin',
      name: 'Jellyfin',
      launchUrl: 'http://192.168.1.50:8096',
      visibility: 'all_users',
      launchLinkVisibility: 'auto',
    });
    seedService(h.db, {
      slug: 'audiobookshelf',
      name: 'Audiobookshelf',
      launchUrl: 'http://10.0.0.20:13378',
      visibility: 'all_users',
      launchLinkVisibility: 'shown',
    });
    seedService(h.db, {
      slug: 'seerr',
      name: 'Seerr',
      launchUrl: 'https://requests.example.com',
      visibility: 'admin_only',
      launchLinkVisibility: 'auto',
    });

    const body = {
      targets: [
        { integration: 'jellyfin', kind: 'movie', id: 'jf-item-1' },
        { integration: 'audiobookshelf', kind: 'audiobook', id: 'li_42' },
        { integration: 'seerr', kind: 'movie', id: '550' },
      ],
    };

    const userRes = await postResolve(h, body, h.alice);
    expect(userRes.statusCode).toBe(200);
    const userLinks: TitleLinkResolveResponse = TitleLinkResolveResponseSchema.parse(userRes.json());
    expect(userLinks.links).toEqual([
      { integration: 'jellyfin', kind: 'movie', id: 'jf-item-1', url: null, label: null },
      {
        integration: 'audiobookshelf',
        kind: 'audiobook',
        id: 'li_42',
        url: 'http://10.0.0.20:13378/item/li_42',
        label: 'Open in Audiobookshelf',
      },
      { integration: 'seerr', kind: 'movie', id: '550', url: null, label: null },
    ]);

    const adminRes = await postResolve(h, body, h.admin);
    expect(adminRes.statusCode).toBe(200);
    const adminLinks = TitleLinkResolveResponseSchema.parse(adminRes.json());
    expect(adminLinks.links).toEqual([
      {
        integration: 'jellyfin',
        kind: 'movie',
        id: 'jf-item-1',
        url: 'http://192.168.1.50:8096/web/#/details?id=jf-item-1',
        label: 'Open in Jellyfin',
      },
      {
        integration: 'audiobookshelf',
        kind: 'audiobook',
        id: 'li_42',
        url: 'http://10.0.0.20:13378/item/li_42',
        label: 'Open in Audiobookshelf',
      },
      {
        integration: 'seerr',
        kind: 'movie',
        id: '550',
        url: 'https://requests.example.com/movie/550',
        label: 'Open in Seerr',
      },
    ]);
  });

  it('returns null for unknown integrations without dropping them', async () => {
    const h = await setup();
    const res = await postResolve(
      h,
      { targets: [{ integration: 'nonexistent-app', kind: 'movie', id: '99' }] },
      h.admin,
    );
    expect(res.statusCode).toBe(200);
    expect(TitleLinkResolveResponseSchema.parse(res.json())).toEqual({
      links: [{ integration: 'nonexistent-app', kind: 'movie', id: '99', url: null, label: null }],
    });
  });

  it('drops targets whose feature is denied for the viewer', async () => {
    const config = loadConfig({ NODE_ENV: 'test', COOKIE_SECURE: 'false' });
    const db = openDatabase(':memory:');
    const alice = who(db, config.sessionSecret, 'alice', 'user');
    const admin = who(db, config.sessionSecret, 'root', 'admin');

    // Deny books and podcasts for alice before buildApp loads feature denials.
    replaceUserDeniedFeatures(db, alice.subject, ['books', 'podcasts']);

    seedService(db, {
      slug: 'calibre-web',
      name: 'Calibre-Web',
      launchUrl: 'https://books.example.com',
    });
    seedService(db, {
      slug: 'audiobookshelf',
      name: 'Audiobookshelf',
      launchUrl: 'https://abs.example.com',
    });

    const app = await buildApp({
      config,
      db,
      logger: false,
      startBackgroundWorkers: false,
    });
    apps.push(app);
    const h: Harness = { app, db, alice, bob: alice, admin };

    const targets = [
      { integration: 'calibre-web', kind: 'book', id: '7' },
      { integration: 'audiobookshelf', kind: 'podcast', id: 'li_pod1' },
      { integration: 'audiobookshelf', kind: 'audiobook', id: 'li_ab1' },
    ];

    const aliceRes = await postResolve(h, { targets }, alice);
    expect(aliceRes.statusCode).toBe(200);
    expect(TitleLinkResolveResponseSchema.parse(aliceRes.json()).links).toEqual([
      {
        integration: 'audiobookshelf',
        kind: 'audiobook',
        id: 'li_ab1',
        url: 'https://abs.example.com/item/li_ab1',
        label: 'Open in Audiobookshelf',
      },
    ]);

    // Admin is not affected by alice's per-user feature denials.
    const adminRes = await postResolve(h, { targets }, admin);
    expect(adminRes.statusCode).toBe(200);
    expect(TitleLinkResolveResponseSchema.parse(adminRes.json()).links).toHaveLength(3);
  });

  it('resolves a fake adapter registered in a test end to end (invariant 7)', async () => {
    const fakeAdapter: TitleLinkAdapter = {
      id: 'acme-media',
      serviceSlugs: ['acme-media'],
      kinds: ['widget'],
      build(_kind, externalId, base) {
        return new URL(`/widgets/${encodeURIComponent(externalId)}`, base);
      },
      label: (serviceName) => `Inspect in ${serviceName}`,
    };

    const h = await setup({ extraTitleLinkAdapters: [fakeAdapter] });
    seedService(h.db, {
      slug: 'acme-media',
      name: 'Acme Media',
      launchUrl: 'https://acme.example.com',
    });

    const res = await postResolve(
      h,
      { targets: [{ integration: 'acme-media', kind: 'widget', id: 'w-42' }] },
      h.alice,
    );
    expect(res.statusCode).toBe(200);
    expect(TitleLinkResolveResponseSchema.parse(res.json())).toEqual({
      links: [
        {
          integration: 'acme-media',
          kind: 'widget',
          id: 'w-42',
          url: 'https://acme.example.com/widgets/w-42',
          label: 'Inspect in Acme Media',
        },
      ],
    });
  });

  it('remains allowed in read-only mode', async () => {
    const h = await setup({}, { READ_ONLY: 'true' });
    seedService(h.db, {
      slug: 'komga',
      name: 'Komga',
      launchUrl: 'https://komga.example.com',
    });

    const res = await postResolve(
      h,
      { targets: [{ integration: 'komga', kind: 'comic', id: '0SERIES1' }] },
      h.alice,
    );
    expect(res.statusCode).toBe(200);
    expect(TitleLinkResolveResponseSchema.parse(res.json())).toEqual({
      links: [
        {
          integration: 'komga',
          kind: 'comic',
          id: '0SERIES1',
          url: 'https://komga.example.com/series/0SERIES1',
          label: 'Open in Komga',
        },
      ],
    });
  });
});
