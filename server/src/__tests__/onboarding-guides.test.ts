import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import type { AuthUser, OnboardingCard } from '@homelobby/shared';
import { openDatabase, upsertUser } from '../db/index.js';
import { writeSetting } from '../db/appSettings.js';
import { createDefaultOnboardingRegistry } from '../integrations/index.js';
import type { AvailabilityGate } from '../services/features/visibility.js';
import { GENERAL_SETTINGS_KEY } from '../services/generalSettingsKey.js';
import {
  createOnboardingRegistry,
  createOnboardingService,
  DEFAULT_ONBOARDING_LINK_HOSTS,
  saveOverride,
  type OnboardingTemplate,
} from '../services/onboarding/index.js';
import { createTestShared } from './helpers/capabilityShared.js';

let db: Database.Database | undefined;

afterEach(() => {
  db?.close();
  db = undefined;
});

function enableService(database: Database.Database, slug: string, enabled = 1): void {
  database
    .prepare(
      "INSERT OR REPLACE INTO services (slug, name, description, category, launch_url, enabled, created_at, updated_at) VALUES (?, ?, '', 'media', 'http://x.lan', ?, 'x', 'x')",
    )
    .run(slug, slug, enabled);
}

function makeUser(database: Database.Database, name: string, role: 'user' | 'admin'): AuthUser {
  return upsertUser(database, {
    plexUserId: `guide-${name}`,
    username: name,
    email: `${name}@example.com`,
    thumb: null,
    role,
  });
}

function setup(options: { features?: AvailabilityGate; extra?: OnboardingTemplate } = {}) {
  const database = openDatabase(':memory:');
  db = database;
  const registry = createDefaultOnboardingRegistry(createTestShared());
  if (options.extra) {
    registry.register(options.extra);
  }
  const service = createOnboardingService({
    registry,
    db: database,
    providers: {},
    log: { warn: vi.fn() },
    cacheTtlMs: 0,
    ...(options.features ? { features: options.features } : {}),
  });
  return {
    database,
    registry,
    service,
    user: makeUser(database, 'viewer', 'user'),
    admin: makeUser(database, 'boss', 'admin'),
  };
}

function ids(cards: readonly OnboardingCard[]): string[] {
  return cards.map((c) => c.id);
}

describe('server app cards (Jellyfin, Emby)', () => {
  it('appear only while that server is configured, on Discover and its Movies and TV filters', async () => {
    const h = setup();
    for (const placement of ['discover', 'discover:movies', 'discover:tv']) {
      expect(ids(await h.service.cardsFor(h.user, placement))).toEqual([]);
    }
    enableService(h.database, 'jellyfin');
    for (const placement of ['discover', 'discover:movies', 'discover:tv']) {
      expect(ids(await h.service.cardsFor(h.user, placement))).toEqual(['jellyfin.apps']);
    }
    enableService(h.database, 'emby');
    expect(ids(await h.service.cardsFor(h.user, 'discover:tv'))).toEqual(['jellyfin.apps', 'emby.apps']);
    enableService(h.database, 'jellyfin', 0);
    expect(ids(await h.service.cardsFor(h.user, 'discover'))).toEqual(['emby.apps']);
  });

  it('link only to allowlisted official hosts and open the Quick Connect guide in-app', async () => {
    const h = setup();
    enableService(h.database, 'jellyfin');
    const [card] = await h.service.cardsFor(h.user, 'discover');
    expect(card?.action).toEqual({ type: 'link', url: 'https://jellyfin.org/downloads/clients/' });
    const urls = (card?.extraLinks ?? []).map((l) => l.url);
    expect(urls).toContain('#/guides?guide=quick-connect');
    for (const url of urls.filter((u) => u.startsWith('https://'))) {
      expect(DEFAULT_ONBOARDING_LINK_HOSTS).toContain(new URL(url).hostname);
    }
    expect(DEFAULT_ONBOARDING_LINK_HOSTS).toContain('emby.media');
  });

  it('can be disabled and reworded by an admin like any other card', async () => {
    const h = setup();
    enableService(h.database, 'jellyfin');
    saveOverride(h.database, 'jellyfin.apps', { title: 'Watch on your TV' });
    expect((await h.service.cardsFor(h.user, 'discover'))[0]?.title).toBe('Watch on your TV');
    saveOverride(h.database, 'jellyfin.apps', { enabled: false });
    expect(await h.service.cardsFor(h.user, 'discover')).toEqual([]);
    saveOverride(h.database, 'jellyfin.apps', { enabled: null, title: null });
    expect((await h.service.cardsFor(h.user, 'discover'))[0]?.title).toBe('Get a Jellyfin app');
  });

  it('can be dismissed per user without hiding it for others', async () => {
    const h = setup();
    enableService(h.database, 'emby');
    const other = makeUser(h.database, 'other', 'user');
    expect(await h.service.dismiss(h.user, 'emby.apps')).toBe(true);
    expect(await h.service.cardsFor(h.user, 'discover')).toEqual([]);
    expect(ids(await h.service.cardsFor(other, 'discover'))).toEqual(['emby.apps']);
  });
});

describe('guide cards on library pages', () => {
  const cases: ReadonlyArray<readonly [placement: string, id: string, guide: string, feature: string]> = [
    ['audiobooks', 'homelobby.audiobook-players', 'audio-players', 'audiobooks'],
    ['podcasts', 'homelobby.podcast-players', 'audio-players', 'podcasts'],
    ['comics', 'homelobby.comic-readers', 'comic-readers', 'comics'],
  ];

  it.each(cases)('%s shows %s, opening the %s guide', async (placement, id, guide) => {
    const h = setup();
    const cards = await h.service.cardsFor(h.user, placement);
    expect(ids(cards)).toEqual([id]);
    expect(cards[0]?.action).toEqual({ type: 'guide', guide });
  });

  it.each(cases)('%s card is hidden while its feature is switched off', async (placement, _id, _guide, feature) => {
    const off = (featureIds: readonly string[]): boolean => !featureIds.includes(feature);
    const h = setup({ features: { canUse: off, anyAvailable: off } });
    expect(await h.service.cardsFor(h.user, placement)).toEqual([]);
  });

  it('music library card needs Navidrome configured and opens the Subsonic guide', async () => {
    const h = setup();
    expect(await h.service.cardsFor(h.user, 'music-library')).toEqual([]);
    enableService(h.database, 'navidrome');
    const cards = await h.service.cardsFor(h.user, 'music-library');
    expect(ids(cards)).toEqual(['navidrome.subsonic-apps']);
    expect(cards[0]?.action).toEqual({ type: 'guide', guide: 'subsonic-apps' });
    expect(cards[0]?.body).toContain('ask your admin how to connect from outside');
  });

  it('can be disabled by an admin', async () => {
    const h = setup();
    saveOverride(h.database, 'homelobby.comic-readers', { enabled: false });
    expect(await h.service.cardsFor(h.user, 'comics')).toEqual([]);
  });
});

describe('authenticator card', () => {
  function requirePolicy(database: Database.Database, on: boolean): void {
    writeSetting(database, GENERAL_SETTINGS_KEY, { requireAdminMfa: on });
  }
  function giveTotp(database: Database.Database, user: AuthUser): void {
    database
      .prepare(
        "INSERT INTO user_totp (user_id, secret_enc, enabled_at, created_at, updated_at) VALUES (?, 'x', 'now', 'now', 'now')",
      )
      .run(user.id);
  }

  it('shows only to admins without an authenticator while the policy is on', async () => {
    const h = setup();
    expect(ids(await h.service.cardsFor(h.admin, 'discover'))).toEqual([]);
    requirePolicy(h.database, true);
    const cards = await h.service.cardsFor(h.admin, 'discover');
    expect(ids(cards)).toEqual(['homelobby.authenticator-setup']);
    expect(cards[0]?.action).toEqual({ type: 'guide', guide: 'authenticator' });
    expect(await h.service.cardsFor(h.user, 'discover')).toEqual([]);
    giveTotp(h.database, h.admin);
    expect(await h.service.cardsFor(h.admin, 'discover')).toEqual([]);
    requirePolicy(h.database, false);
    expect(await h.service.cardsFor(h.admin, 'discover')).toEqual([]);
  });
});

describe('a fake second integration registers its own guide card with no core edits', () => {
  it('renders alongside the built-ins', async () => {
    const fake: OnboardingTemplate = {
      id: 'fakeflix.player',
      serviceSlug: 'fakeflix',
      placements: ['discover:movies'],
      defaultTitle: 'Get the Fakeflix player',
      defaultBody: 'Fakeflix plays on **any** device.',
      actionLabel: 'Open the guide',
      action: { type: 'guide', guide: 'fakeflix-player' },
      enabledByDefault: true,
      isApplicable: (ctx) =>
        ctx.db.prepare<[string], { enabled: number }>('SELECT enabled FROM services WHERE slug = ?').get('fakeflix')
          ?.enabled === 1,
    };
    const h = setup({ extra: fake });
    enableService(h.database, 'jellyfin');
    expect(ids(await h.service.cardsFor(h.user, 'discover:movies'))).toEqual(['jellyfin.apps']);
    enableService(h.database, 'fakeflix');
    expect(ids(await h.service.cardsFor(h.user, 'discover:movies'))).toEqual(['jellyfin.apps', 'fakeflix.player']);
  });

  it('the registry still rejects a guide card whose extra link leaves the allowlist', () => {
    const registry = createOnboardingRegistry({ linkHosts: DEFAULT_ONBOARDING_LINK_HOSTS });
    expect(() =>
      registry.register({
        id: 'fakeflix.bad',
        serviceSlug: 'fakeflix',
        placements: ['discover'],
        defaultTitle: 'x',
        defaultBody: 'y',
        actionLabel: 'z',
        action: { type: 'guide', guide: 'g' },
        extraLinks: [{ label: 'Bad', url: 'https://evil.example.com/app' }],
        enabledByDefault: true,
      }),
    ).toThrow(/allowlist/);
  });
});
