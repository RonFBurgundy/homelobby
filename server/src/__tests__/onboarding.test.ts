import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import {
  OnboardingAdminResponseSchema,
  OnboardingCardsResponseSchema,
  OnboardingDeleteResponseSchema,
  type AuthUser,
} from '@homelobby/shared';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { openDatabase, upsertUser } from '../db/index.js';
import { createTrackseerrClient } from '../providers/index.js';
import { createSession, CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../security/sessions.js';
import {
  createOnboardingRegistry,
  createOnboardingService,
  DEFAULT_ONBOARDING_LINK_HOSTS,
  validateOnboardingBody,
  type OnboardingRegistry,
  type OnboardingTemplate,
} from '../services/onboarding/index.js';
import { createDefaultOnboardingRegistry } from '../integrations/index.js';
import { createTestShared } from './helpers/capabilityShared.js';

const HOSTS = DEFAULT_ONBOARDING_LINK_HOSTS;

function tpl(over: Partial<OnboardingTemplate> & { id: string }): OnboardingTemplate {
  return {
    serviceSlug: 'fakeflix',
    placements: ['music'],
    defaultTitle: 'Fake tip',
    defaultBody: 'A **fake** tip.',
    actionLabel: 'Go',
    action: { type: 'route', route: '#/account' },
    enabledByDefault: true,
    ...over,
  };
}

describe('onboarding markdown validator', () => {
  it('accepts the limited subset', () => {
    expect(
      validateOnboardingBody(
        'Para with **bold** and *italic*.\n\n- one\n- two\n\n[Plexamp](https://www.plexamp.com) and [acct](#/account)',
        HOSTS,
      ),
    ).toEqual({ ok: true });
  });

  it.each([
    ['html tag', '<b>hi</b>'],
    ['script', 'x <script>alert(1)</script>'],
    ['javascript link', '[x](javascript:alert(1))'],
    ['data link', '[x](data:text/html,hi)'],
    ['http link', '[x](http://www.plexamp.com)'],
    ['non-allowlisted host', '[x](https://evil.example.com/a)'],
    ['credentials', '[x](https://user:pw@www.plexamp.com/)'],
    ['image', '![x](https://www.plexamp.com/a.png)'],
    ['malformed link', 'see [x] (y) and [z]( https://www.plexamp.com)'],
    ['empty', '   '],
  ])('rejects %s', (_name, body) => {
    expect(validateOnboardingBody(body, HOSTS).ok).toBe(false);
  });

  it('rejects over-length bodies', () => {
    expect(validateOnboardingBody('a'.repeat(601), HOSTS).ok).toBe(false);
    expect(validateOnboardingBody('a'.repeat(600), HOSTS).ok).toBe(true);
  });
});

describe('onboarding registry', () => {
  it('rejects duplicates and invalid ids, placements and actions', () => {
    const registry = createOnboardingRegistry({ linkHosts: HOSTS });
    registry.register(tpl({ id: 'a.b' }));
    expect(() => registry.register(tpl({ id: 'a.b' }))).toThrow(/already registered/);
    expect(() => registry.register(tpl({ id: 'Bad Id' }))).toThrow(/Invalid onboarding template id/);
    expect(() => registry.register(tpl({ id: 'x.y', placements: ['Bad Place'] }))).toThrow(/placement/);
    expect(() => registry.register(tpl({ id: 'x.y', placements: [] }))).toThrow(/placement/);
    expect(() =>
      registry.register(tpl({ id: 'x.y', action: { type: 'link', url: 'https://evil.example.com' } })),
    ).toThrow(/allowlist/);
    expect(() =>
      registry.register(tpl({ id: 'x.y', action: { type: 'route', route: '#/ok' }, defaultBody: '<i>x</i>' })),
    ).toThrow(/HTML/);
    expect(() =>
      registry.register(
        tpl({ id: 'x.y', extraLinks: [{ label: '   ', url: 'https://www.plexamp.com' }] }),
      ),
    ).toThrow(/label/);
    expect(() =>
      registry.register(
        tpl({ id: 'x.y', extraLinks: [{ label: 'Bad', url: 'https://evil.example.com' }] }),
      ),
    ).toThrow(/allowlist/);
    expect(registry.list().map((t) => t.id)).toEqual(['a.b']);
  });

  it('default registry registers the built-in templates', () => {
    expect(
      createDefaultOnboardingRegistry(createTestShared())
        .list()
        .map((t) => t.id),
    ).toEqual([
      'trackseerr.discover-picks',
      'trackseerr.listenbrainz',
      'plex.plexamp',
      'jellyfin.apps',
      'emby.apps',
      'calibre-web.ereader-email',
      'navidrome.subsonic-apps',
      'homelobby.audiobook-players',
      'homelobby.podcast-players',
      'homelobby.comic-readers',
      'homelobby.authenticator-setup',
    ]);
  });
});

describe('onboarding feature availability', () => {
  it.each([
    ['switched on but not configured', false],
    ['configured', true],
  ])('a feature that is %s decides what users see, not what admins see', async (_name, configured) => {
    const db = openDatabase(':memory:');
    try {
      const user = upsertUser(db, {
        plexUserId: 'plex-alice',
        username: 'alice',
        email: 'alice@example.com',
        thumb: null,
        role: 'user',
      });
      const registry = createOnboardingRegistry({ linkHosts: HOSTS });
      registry.register(tpl({ id: 'fakeflix.comics', featureIds: ['comics'] }));
      const service = createOnboardingService({
        registry,
        db,
        providers: {},
        log: { warn: () => undefined },
        features: { canUse: () => true, anyAvailable: () => configured },
      });
      const expected = configured ? ['fakeflix.comics'] : [];
      expect((await service.statusFor(user)).map((i) => i.id)).toEqual(expected);
      expect((await service.cardsFor(user, 'music')).map((c) => c.id)).toEqual(expected);
      const admin = await service.adminList(user);
      expect(admin.services.flatMap((s) => s.templates.map((t) => t.id))).toEqual([
        'fakeflix.comics',
      ]);
    } finally {
      db.close();
    }
  });
});

describe('onboarding API', () => {
  let app: FastifyInstance | undefined;
  let db: Database.Database | undefined;

  afterEach(async () => {
    await app?.close();
    db?.close();
    app = undefined;
    db = undefined;
  });

  interface Harness {
    readonly app: FastifyInstance;
    readonly db: Database.Database;
    readonly alice: Actor;
    readonly bob: Actor;
    readonly admin: Actor;
    readonly upstream: {
      skipCalls: number;
      artists: number;
      onboardingDone: boolean;
      scrobbled: boolean;
      scrobbleConfig: Record<string, unknown> | null;
    };
  }
  interface Actor {
    readonly user: AuthUser;
    readonly headers: Record<string, string>;
  }

  async function setup(
    opts: {
      registry?: OnboardingRegistry;
      withTrackseerr?: boolean;
      env?: Record<string, string>;
    } = {},
  ): Promise<Harness> {
    const config = loadConfig({
      NODE_ENV: 'test',
      COOKIE_SECURE: 'false',
      ...(opts.withTrackseerr === false
        ? {}
        : { TRACKSEERR_URL: 'http://192.168.1.10:5251', TRACKSEERR_API_KEY: 'trackseerr-secret-key' }),
    });
    const database = openDatabase(':memory:');
    db = database;
    const upstream: Harness['upstream'] = {
      skipCalls: 0,
      artists: 0,
      onboardingDone: false,
      scrobbled: false,
      scrobbleConfig: null,
    };
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      const headers = { 'Content-Type': 'application/json' };
      if (url.pathname === '/api/account/onboarding/skip') {
        upstream.skipCalls += 1;
        upstream.onboardingDone = true;
        return new Response(JSON.stringify({ onboarding_done: true, artists: [] }), { headers });
      }
      if (url.pathname === '/api/account/favorite-artists' && (init?.method ?? 'GET') === 'GET') {
        return new Response(
          JSON.stringify({
            onboarding_done: upstream.onboardingDone,
            artists: Array.from({ length: upstream.artists }, (_, i) => ({
              mbid: `mbid-${i}`,
              name: `Artist ${i}`,
            })),
          }),
          { headers },
        );
      }
      if (url.pathname === '/api/scrobbles/config') {
        if (upstream.scrobbleConfig?.['__status'] === 404) {
          return new Response('{"detail":"not found"}', { status: 404, headers });
        }
        if (upstream.scrobbleConfig === null && !upstream.scrobbled) {
          return new Response(JSON.stringify({ scrobbling_enabled: false }), { headers });
        }
        return new Response(
          JSON.stringify(
            upstream.scrobbleConfig ?? {
              scrobbling_enabled: true,
              lastfm_connected: false,
              lastfm_username: null,
              listenbrainz_connected: true,
              listenbrainz_username: 'alice-lb',
            },
          ),
          { headers },
        );
      }
      return new Response('{}', { status: 404, headers });
    });
    const mk = (plexUserId: string, username: string, role: 'user' | 'admin'): Actor => {
      const user = upsertUser(database, {
        plexUserId,
        username,
        email: `${username}@example.com`,
        thumb: null,
        role,
      });
      const session = createSession(database, { userId: user.id, ttlDays: 7 }, config.sessionSecret);
      return {
        user,
        headers: {
          cookie: `${SESSION_COOKIE_NAME}=${session.rawToken}`,
          [CSRF_HEADER_NAME]: session.csrfToken,
        },
      };
    };
    const built = await buildApp({
      config,
      db: database,
      logger: false,
      onboardingCacheTtlMs: 0,
      ...(opts.withTrackseerr === false ? {} : { trackseerr: createTrackseerrClient({ config, fetchImpl }) }),
      ...(opts.registry ? { onboardingRegistry: opts.registry } : {}),
      ...(opts.env ? { onboardingEnv: opts.env } : {}),
    });
    app = built;
    return {
      app: built,
      db: database,
      alice: mk('61001', 'alice', 'user'),
      bob: mk('61002', 'bob', 'user'),
      admin: mk('61099', 'alice', 'admin'),
      upstream,
    };
  }

  async function cards(h: Harness, actor: Actor, placement: string): Promise<string[]> {
    const res = await h.app.inject({
      method: 'GET',
      url: `/api/onboarding/cards?placement=${encodeURIComponent(placement)}`,
      headers: actor.headers,
    });
    expect(res.statusCode).toBe(200);
    return OnboardingCardsResponseSchema.parse(res.json()).cards.map((c) => c.id);
  }

  function put(h: Harness, actor: Actor, id: string, body: unknown) {
    return h.app.inject({
      method: 'PUT',
      url: `/api/admin/onboarding/${id}`,
      headers: actor.headers,
      payload: body as Record<string, unknown>,
    });
  }

  function postBulk(h: Harness, actor: Actor, body: unknown) {
    return h.app.inject({
      method: 'POST',
      url: '/api/admin/onboarding/bulk',
      headers: actor.headers,
      payload: body as Record<string, unknown>,
    });
  }

  function postAdmin(h: Harness, actor: Actor, body: unknown) {
    return h.app.inject({
      method: 'POST',
      url: '/api/admin/onboarding',
      headers: actor.headers,
      payload: body as Record<string, unknown>,
    });
  }

  function delAdmin(h: Harness, actor: Actor, id: string) {
    return h.app.inject({
      method: 'DELETE',
      url: `/api/admin/onboarding/${id}`,
      headers: actor.headers,
    });
  }

  it('requires auth and a valid placement', async () => {
    const h = await setup();
    const anon = await h.app.inject({ method: 'GET', url: '/api/onboarding/cards?placement=music' });
    expect(anon.statusCode).toBe(401);
    const bad = await h.app.inject({
      method: 'GET',
      url: '/api/onboarding/cards?placement=Bad%20One',
      headers: h.alice.headers,
    });
    expect(bad.statusCode).toBe(400);
  });

  it('shows default-on templates only when applicable', async () => {
    const withTs = await setup();
    expect(await cards(withTs, withTs.alice, 'discover:music')).toEqual(['trackseerr.discover-picks']);
    expect(await cards(withTs, withTs.alice, 'music')).toEqual(['trackseerr.listenbrainz']);
    await app?.close();
    db?.close();

    const without = await setup({ withTrackseerr: false });
    expect(await cards(without, without.alice, 'discover:music')).toEqual([]);
    expect(await cards(without, without.alice, 'music')).toEqual([]);
  });

  it('hides a template for everyone when an admin disables it, and restores on reset', async () => {
    const h = await setup();
    const off = await put(h, h.admin, 'trackseerr.listenbrainz', { enabled: false });
    expect(off.statusCode).toBe(200);
    expect(await cards(h, h.alice, 'music')).toEqual([]);
    expect(await cards(h, h.bob, 'music')).toEqual([]);
    await put(h, h.admin, 'trackseerr.listenbrainz', { enabled: null });
    expect(await cards(h, h.alice, 'music')).toEqual(['trackseerr.listenbrainz']);
    expect(db?.prepare('SELECT COUNT(*) AS n FROM service_onboarding').get()).toEqual({ n: 0 });
  });

  it('lets an admin enable a template that is off by default', async () => {
    const registry = createOnboardingRegistry({ linkHosts: HOSTS });
    registry.register(tpl({ id: 'fakeflix.opt-in', enabledByDefault: false }));
    const h = await setup({ registry });
    expect(await cards(h, h.alice, 'music')).toEqual([]);
    await put(h, h.admin, 'fakeflix.opt-in', { enabled: true });
    expect(await cards(h, h.alice, 'music')).toEqual(['fakeflix.opt-in']);
  });

  it('applies and resets copy overrides', async () => {
    const h = await setup();
    const res = await put(h, h.admin, 'plex.plexamp', { title: 'Try Plexamp', body: 'Get [it](https://plexamp.com).' });
    expect(res.statusCode).toBe(200);
    const admin = OnboardingAdminResponseSchema.parse(res.json());
    const entry = admin.services.flatMap((s) => s.templates).find((t) => t.id === 'plex.plexamp');
    expect(entry).toMatchObject({ title: 'Try Plexamp', titleOverridden: true, defaultTitle: 'Get Plexamp' });

    h.db.prepare("INSERT OR REPLACE INTO services (slug, name, description, category, launch_url, enabled, created_at, updated_at) VALUES ('plex','Plex','','media','http://plex.lan',1,'x','x')").run();
    const listed = await h.app.inject({ method: 'GET', url: '/api/onboarding/cards?placement=music', headers: h.alice.headers });
    const card = OnboardingCardsResponseSchema.parse(listed.json()).cards.find((c) => c.id === 'plex.plexamp');
    expect(card).toMatchObject({ title: 'Try Plexamp', body: 'Get [it](https://plexamp.com).' });

    await put(h, h.admin, 'plex.plexamp', { title: null, body: null });
    const after = await h.app.inject({ method: 'GET', url: '/api/onboarding/cards?placement=music', headers: h.alice.headers });
    expect(OnboardingCardsResponseSchema.parse(after.json()).cards.find((c) => c.id === 'plex.plexamp')?.title).toBe('Get Plexamp');
  });

  it('rejects unsafe or oversized overrides with a 400 and unknown keys/templates', async () => {
    const h = await setup();
    for (const body of [
      { body: '<img src=x onerror=alert(1)>' },
      { body: '[x](javascript:alert(1))' },
      { body: 'a'.repeat(601) },
      { title: 'a'.repeat(81) },
      { title: '<b>x</b>' },
      { extra: true },
    ]) {
      const res = await put(h, h.admin, 'plex.plexamp', body);
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await put(h, h.admin, 'nope.nope', { enabled: true })).statusCode).toBe(404);
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM service_onboarding').get()).toEqual({ n: 0 });
    expect((await put(h, h.admin, 'plex.plexamp', { body: '[x](https://evil.example.com)' })).statusCode).toBe(200);
  });

  it('allows any safe https link in admin copy', async () => {
    const h = await setup({
      env: { ONBOARDING_LINK_HOSTS: 'docs.example.org,apps.apple.com,play.google.com,www.plex.tv' },
    });
    expect((await put(h, h.admin, 'plex.plexamp', { body: '[d](https://docs.example.org/a)' })).statusCode).toBe(200);
    expect((await put(h, h.admin, 'plex.plexamp', { body: '[d](https://www.amazon.com)' })).statusCode).toBe(200);
    expect((await put(h, h.admin, 'plex.plexamp', { body: '[x](javascript:alert(1))' })).statusCode).toBe(400);
    expect((await put(h, h.admin, 'plex.plexamp', { body: '[x](http://insecure.example.com)' })).statusCode).toBe(400);
  });

  it('boots and skips a built-in template whose link host is not allowed', async () => {
    const warn = vi.fn();
    const registry = createDefaultOnboardingRegistry(createTestShared(), {
      linkHosts: ['docs.example.org'],
      log: { warn },
    });
    expect(registry.get('plex.plexamp')).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(3);
    expect(registry.get('jellyfin.apps')).toBeUndefined();
    expect(registry.get('emby.apps')).toBeUndefined();
    expect(registry.get('homelobby.comic-readers')).toBeDefined();
    expect(warn).toHaveBeenCalledWith(
      { templateId: 'plex.plexamp', host: 'apps.apple.com' },
      expect.stringContaining('ONBOARDING_LINK_HOSTS'),
    );

    const h = await setup({ env: { ONBOARDING_LINK_HOSTS: 'docs.example.org' } });
    h.db
      .prepare("INSERT OR REPLACE INTO services (slug, name, description, category, launch_url, enabled, created_at, updated_at) VALUES ('plex','Plex','','media','http://plex.lan',1,'x','x')")
      .run();
    expect(await cards(h, h.alice, 'music')).not.toContain('plex.plexamp');
    const admin = await h.app.inject({ method: 'GET', url: '/api/admin/onboarding', headers: h.admin.headers });
    const ids = OnboardingAdminResponseSchema.parse(admin.json()).services.flatMap((s) => s.templates.map((t) => t.id));
    expect(ids).not.toContain('plex.plexamp');
    expect(ids).toContain('trackseerr.listenbrainz');
  });

  it('keeps dismissal per user and idempotent', async () => {
    const h = await setup();
    const url = '/api/onboarding/cards/trackseerr.listenbrainz/dismiss';
    for (let i = 0; i < 2; i += 1) {
      const res = await h.app.inject({ method: 'POST', url, headers: h.alice.headers });
      expect(res.statusCode).toBe(200);
    }
    expect(await cards(h, h.alice, 'music')).toEqual([]);
    expect(await cards(h, h.bob, 'music')).toEqual(['trackseerr.listenbrainz']);
    const noCsrf = await h.app.inject({
      method: 'POST',
      url,
      headers: { cookie: h.bob.headers['cookie'] ?? '' },
    });
    expect(noCsrf.statusCode).toBe(403);
    const missing = await h.app.inject({
      method: 'POST',
      url: '/api/onboarding/cards/nope.nope/dismiss',
      headers: h.alice.headers,
    });
    expect(missing.statusCode).toBe(404);
  });

  it('tells new users where to change their picks later', async () => {
    const h = await setup();
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/onboarding/cards?placement=discover',
      headers: h.alice.headers,
    });
    const card = OnboardingCardsResponseSchema.parse(res.json()).cards[0];
    expect(card).toMatchObject({ title: 'Make Discover yours', actionLabel: 'Pick artists' });
    expect(card?.body.endsWith('You can change these any time in Account › Music & Concerts.')).toBe(true);
  });

  it('hides cards once the integration reports completion', async () => {
    const h = await setup();
    expect(await cards(h, h.alice, 'music')).toEqual(['trackseerr.listenbrainz']);
    h.upstream.scrobbled = true;
    expect(await cards(h, h.alice, 'music')).toEqual([]);

    expect(await cards(h, h.alice, 'discover')).toEqual(['trackseerr.discover-picks']);
    h.upstream.artists = 3;
    expect(await cards(h, h.alice, 'discover')).toEqual([]);
  });

  it('scrobbling card completes for lastfm-only or listenbrainz-only, not when disabled', async () => {
    const h = await setup();
    const base = { scrobbling_enabled: true, lastfm_connected: false, listenbrainz_connected: false };
    h.upstream.scrobbleConfig = { ...base, lastfm_connected: true, lastfm_username: 'alice-fm' };
    expect(await cards(h, h.alice, 'music')).toEqual([]);
    h.upstream.scrobbleConfig = { ...base, listenbrainz_connected: true, listenbrainz_username: 'a' };
    expect(await cards(h, h.alice, 'music')).toEqual([]);
    h.upstream.scrobbleConfig = { ...base, scrobbling_enabled: false, lastfm_connected: true };
    expect(await cards(h, h.alice, 'music')).toEqual(['trackseerr.listenbrainz']);
    h.upstream.scrobbleConfig = base;
    expect(await cards(h, h.alice, 'music')).toEqual(['trackseerr.listenbrainz']);
  });

  it('keeps the scrobbling card visible when TrackSeerr has no config for the user yet', async () => {
    const h = await setup();
    h.upstream.scrobbleConfig = { __status: 404 };
    expect(await cards(h, h.alice, 'music')).toEqual(['trackseerr.listenbrainz']);
  });

  it('hides the e-reader card once the user has a device', async () => {
    const registry = createDefaultOnboardingRegistry(createTestShared());
    const h = await setup({ registry });
    // calibre-web is not configured in this harness, so the card is inapplicable.
    expect(await cards(h, h.alice, 'books')).toEqual([]);
    const tpl2 = registry.get('calibre-web.ereader-email');
    expect(tpl2?.isComplete).toBeDefined();
    const ctx = { user: h.alice.user, db: h.db, providers: {} };
    expect(await tpl2?.isComplete?.(ctx)).toBe(false);
    h.db
      .prepare(
        "INSERT INTO user_ereader_devices (user_id, label, email, is_default, created_at) VALUES (?, 'k', 'k@kindle.com', 1, 'x')",
      )
      .run(h.alice.user.id);
    expect(await tpl2?.isComplete?.(ctx)).toBe(true);
  });

  it('syncs TrackSeerr skip and card dismissal both ways', async () => {
    const h = await setup();
    const dismiss = await h.app.inject({
      method: 'POST',
      url: '/api/onboarding/cards/trackseerr.discover-picks/dismiss',
      headers: h.alice.headers,
    });
    expect(dismiss.statusCode).toBe(200);
    expect(h.upstream.skipCalls).toBe(1);

    const skip = await h.app.inject({
      method: 'POST',
      url: '/api/account/music/onboarding/skip',
      headers: h.bob.headers,
    });
    expect(skip.statusCode).toBe(200);
    expect(h.upstream.skipCalls).toBe(2);
    const row = h.db
      .prepare('SELECT COUNT(*) AS n FROM user_onboarding_dismissals WHERE user_id = ? AND template_id = ?')
      .get(h.bob.user.id, 'trackseerr.discover-picks');
    expect(row).toEqual({ n: 1 });
  });

  it('keeps a local dismissal when the upstream skip fails', async () => {
    const registry = createOnboardingRegistry({ linkHosts: HOSTS });
    registry.register(
      tpl({
        id: 'fakeflix.sync',
        onDismiss: () => {
          throw new Error('upstream down');
        },
      }),
    );
    const h = await setup({ registry });
    const res = await h.app.inject({
      method: 'POST',
      url: '/api/onboarding/cards/fakeflix.sync/dismiss',
      headers: h.alice.headers,
    });
    expect(res.statusCode).toBe(200);
    expect(await cards(h, h.alice, 'music')).toEqual([]);
  });

  it('serves a fakeflix template registered via BuildAppOptions with no core edits', async () => {
    const registry = createDefaultOnboardingRegistry(createTestShared());
    registry.register(
      tpl({
        id: 'fakeflix.tip',
        placements: ['fakeflix'],
        isApplicable: () => true,
        action: { type: 'link', url: 'https://www.plexamp.com/x' },
      }),
    );
    const h = await setup({ registry, withTrackseerr: false });
    expect(await cards(h, h.alice, 'fakeflix')).toEqual(['fakeflix.tip']);
    const admin = await h.app.inject({ method: 'GET', url: '/api/admin/onboarding', headers: h.admin.headers });
    const parsed = OnboardingAdminResponseSchema.parse(admin.json());
    expect(parsed.services.find((s) => s.serviceSlug === 'fakeflix')?.templates[0]?.applicable).toBe(true);
    // Unconfigured services are still listed for admins, flagged inapplicable.
    const trackseerr = parsed.services.find((s) => s.serviceSlug === 'trackseerr');
    expect(trackseerr?.templates.every((t) => !t.applicable)).toBe(true);
  });

  it('blocks non-admins from the admin routes', async () => {
    const h = await setup();
    const get = await h.app.inject({ method: 'GET', url: '/api/admin/onboarding', headers: h.alice.headers });
    expect(get.statusCode).toBe(403);
    const res = await put(h, h.alice, 'plex.plexamp', { enabled: false });
    expect(res.statusCode).toBe(403);
    const anon = await h.app.inject({ method: 'GET', url: '/api/admin/onboarding' });
    expect(anon.statusCode).toBe(401);
  });

  it('creates, lists and deletes a custom card', async () => {
    const h = await setup();
    const created = await postAdmin(h, h.admin, {
      id: 'custom.announce',
      serviceSlug: 'plex',
      placements: ['music'],
      title: 'Announce',
      body: 'A **custom** card.',
      actionLabel: 'Go',
      action: { type: 'route', route: '#/account' },
    });
    expect(created.statusCode).toBe(200);
    const admin = OnboardingAdminResponseSchema.parse(created.json());
    const plexGroup = admin.services.find((s) => s.serviceSlug === 'plex');
    const customEntry = plexGroup?.templates.find((t) => t.id === 'custom.announce');
    expect(customEntry).toMatchObject({
      id: 'custom.announce',
      custom: true,
      title: 'Announce',
      actionLabel: 'Go',
      action: { type: 'route', route: '#/account' },
      actionOverridden: false,
      extraLinks: [],
      extraLinksOverridden: false,
    });

    expect(await cards(h, h.alice, 'music')).toContain('custom.announce');

    const dismissed = await h.app.inject({
      method: 'POST',
      url: '/api/onboarding/cards/custom.announce/dismiss',
      headers: h.alice.headers,
    });
    expect(dismissed.statusCode).toBe(200);
    expect(await cards(h, h.alice, 'music')).not.toContain('custom.announce');
    expect(await cards(h, h.bob, 'music')).toContain('custom.announce');

    const deleted = await delAdmin(h, h.admin, 'custom.announce');
    expect(deleted.statusCode).toBe(200);
    expect(OnboardingDeleteResponseSchema.parse(deleted.json())).toEqual({ ok: true });
    expect(await cards(h, h.bob, 'music')).not.toContain('custom.announce');
    expect((await delAdmin(h, h.admin, 'custom.announce')).statusCode).toBe(404);
    expect((await delAdmin(h, h.admin, 'plex.plexamp')).statusCode).toBe(400);
  });

  it('rejects a duplicate custom id and unsafe links on create', async () => {
    const h = await setup();
    const base = {
      id: 'custom.dup',
      serviceSlug: 'plex',
      placements: ['music'],
      title: 'Dup',
      body: 'Body copy.',
      actionLabel: 'Open',
      action: { type: 'route', route: '#/account' },
    };
    expect((await postAdmin(h, h.admin, base)).statusCode).toBe(200);
    expect((await postAdmin(h, h.admin, base)).statusCode).toBe(400);
    expect((await postAdmin(h, h.admin, { ...base, id: 'plex.plexamp' })).statusCode).toBe(400);

    const anySafeHost = await postAdmin(h, h.admin, {
      ...base,
      id: 'custom.any-host',
      action: { type: 'link', url: 'https://evil.example.com' },
    });
    expect(anySafeHost.statusCode).toBe(200);

    const anySafeExtra = await postAdmin(h, h.admin, {
      ...base,
      id: 'custom.any-extra',
      extraLinks: [{ label: 'Any', url: 'https://evil.example.com' }],
    });
    expect(anySafeExtra.statusCode).toBe(200);

    const badScheme = await postAdmin(h, h.admin, {
      ...base,
      id: 'custom.bad-scheme',
      action: { type: 'link', url: 'javascript:alert(1)' },
    });
    expect(badScheme.statusCode).toBe(400);

    const badExtraScheme = await postAdmin(h, h.admin, {
      ...base,
      id: 'custom.bad-extra-scheme',
      extraLinks: [{ label: 'x', url: 'data:text/html,hi' }],
    });
    expect(badExtraScheme.statusCode).toBe(400);

    const badFlow = await postAdmin(h, h.admin, {
      ...base,
      id: 'custom.flow',
      action: { type: 'flow', flow: 'music.artist-picker' },
    });
    expect(badFlow.statusCode).toBe(400);
  });

  it('edits a built-in card action, extraLinks and resets them', async () => {
    const h = await setup();
    const updated = await put(h, h.admin, 'plex.plexamp', {
      action: { type: 'link', url: 'https://apps.apple.com/app/plexamp/id1452214826' },
      actionLabel: 'Download on iOS',
      extraLinks: [{ label: 'Web', url: 'https://www.plexamp.com' }],
    });
    expect(updated.statusCode).toBe(200);
    const admin = OnboardingAdminResponseSchema.parse(updated.json());
    const entry = admin.services.flatMap((s) => s.templates).find((t) => t.id === 'plex.plexamp');
    expect(entry).toMatchObject({
      actionOverridden: true,
      actionLabel: 'Download on iOS',
      defaultActionLabel: 'Get Plexamp',
      extraLinks: [{ label: 'Web', url: 'https://www.plexamp.com' }],
      extraLinksOverridden: true,
      custom: false,
    });

    const reset = await put(h, h.admin, 'plex.plexamp', {
      action: null,
      actionLabel: null,
      extraLinks: null,
    });
    expect(reset.statusCode).toBe(200);
    const after = OnboardingAdminResponseSchema.parse(reset.json());
    const resetEntry = after.services.flatMap((s) => s.templates).find((t) => t.id === 'plex.plexamp');
    expect(resetEntry).toMatchObject({
      actionOverridden: false,
      actionLabel: 'Get Plexamp',
      extraLinksOverridden: false,
    });
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM service_onboarding').get()).toEqual({ n: 0 });
  });

  it('blocks non-admins from POST/DELETE and blocks flow/guide action edits', async () => {
    const h = await setup();
    const createRes = await postAdmin(h, h.alice, {
      id: 'custom.nope',
      serviceSlug: 'plex',
      placements: ['music'],
      title: 'Nope',
      body: 'Body.',
      actionLabel: 'Go',
      action: { type: 'route', route: '#/account' },
    });
    expect(createRes.statusCode).toBe(403);
    expect((await delAdmin(h, h.alice, 'plex.plexamp')).statusCode).toBe(403);

    expect(
      (await put(h, h.admin, 'plex.plexamp', { action: { type: 'flow', flow: 'x' } })).statusCode,
    ).toBe(400);
    expect(
      (await put(h, h.admin, 'plex.plexamp', { action: { type: 'guide', guide: 'kindle' } }))
        .statusCode,
    ).toBe(400);
  });

  it('plexamp card exposes app-store extraLinks', async () => {
    const h = await setup();
    h.db
      .prepare(
        "INSERT OR REPLACE INTO services (slug, name, description, category, launch_url, enabled, created_at, updated_at) VALUES ('plex','Plex','','media','http://plex.lan',1,'x','x')",
      )
      .run();
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/onboarding/cards?placement=music',
      headers: h.alice.headers,
    });
    expect(res.statusCode).toBe(200);
    const parsed = OnboardingCardsResponseSchema.parse(res.json());
    const plexamp = parsed.cards.find((c) => c.id === 'plex.plexamp');
    expect(plexamp).toMatchObject({
      id: 'plex.plexamp',
      actionLabel: 'Get Plexamp',
      action: { type: 'link', url: 'https://apps.apple.com/app/plexamp/id1452214826' },
      extraLinks: [
        { label: 'Android', url: 'https://play.google.com/store/apps/details?id=tv.plex.labs.plexamp' },
        { label: 'Desktop', url: 'https://www.plex.tv/plexamp/' },
      ],
    });
    const scrobble = parsed.cards.find((c) => c.id === 'trackseerr.listenbrainz');
    expect(scrobble).toBeDefined();
    expect(scrobble && 'extraLinks' in scrobble).toBe(false);
  });

  it('updates placements on a custom card', async () => {
    const h = await setup();
    const created = await postAdmin(h, h.admin, {
      id: 'custom.movable',
      serviceSlug: 'plex',
      placements: ['discover'],
      title: 'Movable card',
      body: 'Start here',
      actionLabel: 'Open',
      action: { type: 'route', route: '#/music' },
    });
    expect(created.statusCode).toBe(200);
    expect(await cards(h, h.alice, 'music')).not.toContain('custom.movable');

    const updated = await put(h, h.admin, 'custom.movable', { placements: ['music', 'books'] });
    expect(updated.statusCode).toBe(200);
    const adminParsed = OnboardingAdminResponseSchema.parse(updated.json());
    const card = adminParsed.services
      .flatMap((s) => s.templates)
      .find((t) => t.id === 'custom.movable');
    expect(card?.placements).toEqual(['music', 'books']);
    expect(await cards(h, h.alice, 'music')).toContain('custom.movable');
  });

  it('overrides built-in placements, honours them in cardsFor, and resets with null', async () => {
    const h = await setup();
    h.db
      .prepare(
        "INSERT OR REPLACE INTO services (slug, name, description, category, launch_url, enabled, created_at, updated_at) VALUES ('plex','Plex','','media','http://plex.lan',1,'x','x')",
      )
      .run();

    expect(await cards(h, h.alice, 'music')).toContain('plex.plexamp');
    expect(await cards(h, h.alice, 'books')).not.toContain('plex.plexamp');

    const updated = await put(h, h.admin, 'plex.plexamp', { placements: ['books', 'discover'] });
    expect(updated.statusCode).toBe(200);
    const adminAfterSet = OnboardingAdminResponseSchema.parse(updated.json());
    const entryAfterSet = adminAfterSet.services
      .flatMap((s) => s.templates)
      .find((t) => t.id === 'plex.plexamp');
    expect(entryAfterSet).toMatchObject({
      placements: ['books', 'discover'],
      defaultPlacements: ['music'],
      placementsOverridden: true,
    });

    expect(await cards(h, h.alice, 'books')).toContain('plex.plexamp');
    expect(await cards(h, h.alice, 'discover')).toContain('plex.plexamp');
    expect(await cards(h, h.alice, 'music')).not.toContain('plex.plexamp');

    const reset = await put(h, h.admin, 'plex.plexamp', { placements: null });
    expect(reset.statusCode).toBe(200);
    const adminAfterReset = OnboardingAdminResponseSchema.parse(reset.json());
    const entryAfterReset = adminAfterReset.services
      .flatMap((s) => s.templates)
      .find((t) => t.id === 'plex.plexamp');
    expect(entryAfterReset).toMatchObject({
      placements: ['music'],
      defaultPlacements: ['music'],
      placementsOverridden: false,
    });
    expect(h.db.prepare('SELECT COUNT(*) AS n FROM service_onboarding').get()).toEqual({ n: 0 });
    expect(await cards(h, h.alice, 'music')).toContain('plex.plexamp');
    expect(await cards(h, h.alice, 'books')).not.toContain('plex.plexamp');
  });

  it('rejects null placements on custom cards and sets defaultPlacements on custom cards', async () => {
    const h = await setup();
    const created = await postAdmin(h, h.admin, {
      id: 'custom.no-default',
      serviceSlug: 'plex',
      placements: ['discover'],
      title: 'Card',
      body: 'Body',
      actionLabel: 'Open',
      action: { type: 'route', route: '#/music' },
    });
    expect(created.statusCode).toBe(200);
    const createdEntry = OnboardingAdminResponseSchema.parse(created.json())
      .services.flatMap((s) => s.templates)
      .find((t) => t.id === 'custom.no-default');
    expect(createdEntry).toMatchObject({
      placements: ['discover'],
      defaultPlacements: ['discover'],
      placementsOverridden: false,
    });

    const res = await put(h, h.admin, 'custom.no-default', { placements: null });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'Custom cards have no default placements.' });
  });

  it('bulk updates enabled and placements atomically across built-in and custom cards', async () => {
    const h = await setup();
    h.db
      .prepare(
        "INSERT OR REPLACE INTO services (slug, name, description, category, launch_url, enabled, created_at, updated_at) VALUES ('plex','Plex','','media','http://plex.lan',1,'x','x')",
      )
      .run();

    const created = await postAdmin(h, h.admin, {
      id: 'custom.bulk-one',
      serviceSlug: 'plex',
      placements: ['discover', 'requests'],
      title: 'Bulk custom',
      body: 'Body copy',
      actionLabel: 'Open',
      action: { type: 'route', route: '#/music' },
    });
    expect(created.statusCode).toBe(200);

    // Enable/disable and add/remove placements across built-in + custom in one request.
    const bulkRes = await postBulk(h, h.admin, {
      templateIds: ['plex.plexamp', 'custom.bulk-one'],
      enabled: false,
      addPlacements: ['books'],
      removePlacements: ['requests'],
    });
    expect(bulkRes.statusCode).toBe(200);
    const parsedBulk = OnboardingAdminResponseSchema.parse(bulkRes.json()).services.flatMap(
      (s) => s.templates,
    );
    const plexamp = parsedBulk.find((t) => t.id === 'plex.plexamp');
    const customOne = parsedBulk.find((t) => t.id === 'custom.bulk-one');
    expect(plexamp).toMatchObject({
      enabled: false,
      placements: ['music', 'books'],
      defaultPlacements: ['music'],
      placementsOverridden: true,
    });
    expect(customOne).toMatchObject({
      enabled: false,
      placements: ['discover', 'books'],
      defaultPlacements: ['discover', 'books'],
      placementsOverridden: false,
    });

    // Re-enable and remove 'books' from plex.plexamp: reverting to default clears placements_override.
    const revertRes = await postBulk(h, h.admin, {
      templateIds: ['plex.plexamp'],
      enabled: true,
      removePlacements: ['books'],
    });
    expect(revertRes.statusCode).toBe(200);
    const reverted = OnboardingAdminResponseSchema.parse(revertRes.json())
      .services.flatMap((s) => s.templates)
      .find((t) => t.id === 'plex.plexamp');
    expect(reverted).toMatchObject({
      enabled: true,
      placements: ['music'],
      defaultPlacements: ['music'],
      placementsOverridden: false,
    });
    expect(await cards(h, h.alice, 'music')).toContain('plex.plexamp');
  });

  it('rejects bulk updates that yield empty or over-max placements or unknown ids without applying anything', async () => {
    const h = await setup();
    const created = await postAdmin(h, h.admin, {
      id: 'custom.full-four',
      serviceSlug: 'plex',
      placements: ['discover', 'music', 'books', 'requests'],
      title: 'Full four',
      body: 'Body copy',
      actionLabel: 'Open',
      action: { type: 'route', route: '#/music' },
    });
    expect(created.statusCode).toBe(200);

    // Empty placement result on plex.plexamp should fail 400 and not disable custom.full-four.
    const emptyRes = await postBulk(h, h.admin, {
      templateIds: ['custom.full-four', 'plex.plexamp'],
      enabled: false,
      removePlacements: ['music'],
    });
    expect(emptyRes.statusCode).toBe(400);
    expect((emptyRes.json() as { error: string }).error).toContain('plex.plexamp');

    // Over-max placement result on custom.full-four should fail 400 and not modify plex.plexamp.
    const overMaxRes = await postBulk(h, h.admin, {
      templateIds: ['plex.plexamp', 'custom.full-four'],
      enabled: false,
      addPlacements: ['services'],
    });
    expect(overMaxRes.statusCode).toBe(400);
    expect((overMaxRes.json() as { error: string }).error).toContain('custom.full-four');

    // Unknown template id should fail 404 listing the missing id and apply nothing.
    const missingRes = await postBulk(h, h.admin, {
      templateIds: ['plex.plexamp', 'nope.missing'],
      enabled: false,
    });
    expect(missingRes.statusCode).toBe(404);
    expect((missingRes.json() as { error: string }).error).toContain('nope.missing');

    // Verify nothing was applied by any of the failing requests.
    const adminAfter = OnboardingAdminResponseSchema.parse(
      (await h.app.inject({ method: 'GET', url: '/api/admin/onboarding', headers: h.admin.headers }))
        .json(),
    ).services.flatMap((s) => s.templates);
    expect(adminAfter.find((t) => t.id === 'plex.plexamp')).toMatchObject({
      enabled: true,
      placements: ['music'],
      placementsOverridden: false,
    });
    expect(adminAfter.find((t) => t.id === 'custom.full-four')).toMatchObject({
      enabled: true,
      placements: ['discover', 'music', 'books', 'requests'],
    });

    // Empty change payload fails schema refine with 400.
    const noChange = await postBulk(h, h.admin, { templateIds: ['plex.plexamp'] });
    expect(noChange.statusCode).toBe(400);
  });

  it('enforces auth, admin role, and CSRF on POST /api/admin/onboarding/bulk', async () => {
    const h = await setup();
    const payload = { templateIds: ['plex.plexamp'], enabled: false };

    const anon = await h.app.inject({ method: 'POST', url: '/api/admin/onboarding/bulk', payload });
    expect(anon.statusCode).toBe(401);

    const nonAdmin = await postBulk(h, h.alice, payload);
    expect(nonAdmin.statusCode).toBe(403);

    const noCsrf = await h.app.inject({
      method: 'POST',
      url: '/api/admin/onboarding/bulk',
      headers: { cookie: h.admin.headers['cookie'] ?? '' },
      payload,
    });
    expect(noCsrf.statusCode).toBe(403);
  });

  it('safely ignores invalid placements_override JSON or invalid entries', async () => {
    const h = await setup();
    h.db
      .prepare(
        "INSERT OR REPLACE INTO services (slug, name, description, category, launch_url, enabled, created_at, updated_at) VALUES ('plex','Plex','','media','http://plex.lan',1,'x','x')",
      )
      .run();

    h.db
      .prepare(
        "INSERT INTO service_onboarding (template_id, placements_override, updated_at) VALUES ('plex.plexamp', '{bad-json', 'x')",
      )
      .run();
    expect(await cards(h, h.alice, 'music')).toContain('plex.plexamp');

    h.db
      .prepare(
        "UPDATE service_onboarding SET placements_override = '[\"books\", \"Invalid Placement!\"]' WHERE template_id = 'plex.plexamp'",
      )
      .run();
    expect(await cards(h, h.alice, 'books')).toContain('plex.plexamp');
    expect(await cards(h, h.alice, 'music')).not.toContain('plex.plexamp');

    h.db
      .prepare(
        "UPDATE service_onboarding SET placements_override = '[\"Invalid Only!\"]' WHERE template_id = 'plex.plexamp'",
      )
      .run();
    expect(await cards(h, h.alice, 'music')).toContain('plex.plexamp');
  });

  it('rejects empty placements on update', async () => {
    const h = await setup();
    const created = await postAdmin(h, h.admin, {
      id: 'custom.empty-placements',
      serviceSlug: 'plex',
      placements: ['discover'],
      title: 'Card',
      body: 'Body',
      actionLabel: 'Open',
      action: { type: 'route', route: '#/music' },
    });
    expect(created.statusCode).toBe(200);

    const res = await put(h, h.admin, 'custom.empty-placements', { placements: [] });
    expect(res.statusCode).toBe(400);
  });
});

describe('onboarding service check budget', () => {
  it('a hanging or failing check does not block other cards', async () => {
    vi.useFakeTimers();
    try {
      const db = openDatabase(':memory:');
      const user = upsertUser(db, {
        plexUserId: '1',
        username: 'u',
        email: 'u@example.com',
        thumb: null,
        role: 'user',
      });
      const registry = createOnboardingRegistry({ linkHosts: HOSTS });
      registry.register(tpl({ id: 'slow.check', isComplete: () => new Promise<boolean>(() => undefined) }));
      registry.register(
        tpl({
          id: 'broken.check',
          isComplete: () => {
            throw new Error('boom');
          },
        }),
      );
      registry.register(tpl({ id: 'fine.card' }));
      const warn = vi.fn();
      const service = createOnboardingService({ registry, db, providers: {}, log: { warn } });
      const pending = service.cardsFor(user, 'music');
      await vi.advanceTimersByTimeAsync(2100);
      const result = await pending;
      expect(result.map((c) => c.id).sort()).toEqual(['broken.check', 'fine.card', 'slow.check']);
      expect(warn).toHaveBeenCalledTimes(2);
      db.close();
    } finally {
      vi.useRealTimers();
    }
  });
});
