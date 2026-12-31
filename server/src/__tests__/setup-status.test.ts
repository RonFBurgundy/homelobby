import { afterEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import {
  SetupOverviewResponseSchema,
  UserSetupResponseSchema,
  type AuthUser,
} from '@homelobby/shared';
import { openDatabase, upsertUser } from '../db/index.js';
import type { AvailabilityGate } from '../services/features/visibility.js';
import { upsertIdentity } from '../services/identity/store.js';
import {
  createOnboardingRegistry,
  createOnboardingService,
  DEFAULT_ONBOARDING_LINK_HOSTS,
  recordDismissal,
  saveOverride,
  type OnboardingTemplate,
} from '../services/onboarding/index.js';
import {
  createLinkedAccountsSetupSource,
  createLocalSetupSource,
  createOnboardingSetupSource,
  createSetupService,
  createSetupSourceRegistry,
  type SetupLogger,
  type SetupSource,
  type SetupSourceItem,
} from '../services/setup/index.js';

function makeLogger(): {
  readonly log: SetupLogger;
  readonly warnings: Array<{ obj: object; msg: string }>;
} {
  const warnings: Array<{ obj: object; msg: string }> = [];
  return {
    warnings,
    log: {
      warn(obj, msg) {
        warnings.push({ obj, msg });
      },
    },
  };
}

function makeUser(
  overrides: Partial<AuthUser> & { readonly id: number; readonly username: string },
): AuthUser {
  return {
    id: overrides.id,
    plexUserId: overrides.plexUserId ?? `plex-${overrides.username}`,
    authProvider: overrides.authProvider ?? 'plex',
    username: overrides.username,
    email: overrides.email ?? `${overrides.username}@example.com`,
    thumb: overrides.thumb ?? null,
    role: overrides.role ?? 'user',
    subject: overrides.subject ?? null,
  };
}

function tpl(over: Partial<OnboardingTemplate> & { readonly id: string }): OnboardingTemplate {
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

function seedUser(db: Database.Database, username: string): AuthUser {
  return upsertUser(db, {
    plexUserId: `plex-${username}`,
    username,
    email: `${username}@example.com`,
    thumb: `https://example.com/${username}.png`,
    role: 'user',
  });
}

const dbs: Database.Database[] = [];

afterEach(() => {
  for (const db of dbs) db.close();
  dbs.length = 0;
  vi.restoreAllMocks();
});

function openTestDb(): Database.Database {
  const db = openDatabase(':memory:');
  dbs.push(db);
  return db;
}

describe('setup-status-core', () => {
  it('onboarding statusFor reports done, dismissed and todo, skips disabled, hidden and not-applicable templates', async () => {
    const db = openTestDb();
    const alice = seedUser(db, 'alice');
    const { log } = makeLogger();

    const registry = createOnboardingRegistry({ linkHosts: DEFAULT_ONBOARDING_LINK_HOSTS });
    registry.register(
      tpl({
        id: 'svc.done',
        serviceSlug: 'trackseerr',
        defaultTitle: 'Done card',
        isComplete: () => true,
      }),
    );
    registry.register(
      tpl({
        id: 'svc.dismissed',
        serviceSlug: 'plex',
        defaultTitle: 'Original dismissed title',
        isComplete: () => false,
      }),
    );
    registry.register(
      tpl({
        id: 'svc.todo',
        serviceSlug: 'calibre-web',
        defaultTitle: 'Todo card',
      }),
    );
    registry.register(
      tpl({
        id: 'svc.disabled-default',
        defaultTitle: 'Disabled by default',
        enabledByDefault: false,
      }),
    );
    registry.register(
      tpl({
        id: 'svc.disabled-override',
        defaultTitle: 'Disabled by override',
        enabledByDefault: true,
      }),
    );
    registry.register(
      tpl({
        id: 'svc.hidden-feature',
        defaultTitle: 'Hidden by feature gate',
        featureIds: ['music'],
      }),
    );
    registry.register(
      tpl({
        id: 'svc.not-applicable',
        defaultTitle: 'Not applicable',
        isApplicable: () => false,
      }),
    );

    saveOverride(db, 'svc.disabled-override', { enabled: false });
    saveOverride(db, 'svc.dismissed', { title: 'Overridden dismissed title' });
    recordDismissal(db, alice.id, 'svc.dismissed');
    // Dismissing a completed card still reports 'done' with at: null.
    recordDismissal(db, alice.id, 'svc.done');

    const features: AvailabilityGate = {
      canUse: (ids) => !ids.includes('music'),
      anyAvailable: (ids) => !ids.includes('music'),
    };

    const onboarding = createOnboardingService({
      registry,
      db,
      providers: {},
      log,
      features,
    });

    const statuses = await onboarding.statusFor(alice);
    expect(statuses.map((s) => s.id)).toEqual(['svc.done', 'svc.dismissed', 'svc.todo']);

    const doneItem = statuses.find((s) => s.id === 'svc.done');
    expect(doneItem).toEqual({
      id: 'svc.done',
      serviceSlug: 'trackseerr',
      title: 'Done card',
      state: 'done',
      at: null,
      action: { type: 'route', route: '#/account' },
    });

    const dismissedItem = statuses.find((s) => s.id === 'svc.dismissed');
    expect(dismissedItem).toMatchObject({
      id: 'svc.dismissed',
      serviceSlug: 'plex',
      title: 'Overridden dismissed title',
      state: 'dismissed',
    });
    expect(typeof dismissedItem?.at).toBe('string');
    expect(dismissedItem?.at).not.toBe('');

    const todoItem = statuses.find((s) => s.id === 'svc.todo');
    expect(todoItem).toEqual({
      id: 'svc.todo',
      serviceSlug: 'calibre-web',
      title: 'Todo card',
      state: 'todo',
      at: null,
      action: { type: 'route', route: '#/account' },
    });
  });

  it("linked accounts and local setup only report the given user's rows", async () => {
    const db = openTestDb();
    const alice = seedUser(db, 'alice');
    const bob = seedUser(db, 'bob');

    upsertIdentity(db, {
      userId: alice.id,
      integration: 'seerr',
      externalId: 'seerr-1',
      username: 'alice_seerr',
    });
    upsertIdentity(db, {
      userId: bob.id,
      integration: 'trackseerr',
      externalId: 'ts-2',
      username: 'bob_ts',
    });

    db.prepare(
      `INSERT INTO user_ereader_devices (user_id, label, email, is_default, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(alice.id, 'Kindle', 'secret-alice@kindle.com', 1, '2026-01-10T10:00:00.000Z');
    db.prepare(
      `INSERT INTO user_ereader_devices (user_id, label, email, is_default, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(alice.id, 'Kobo', 'secret-kobo@example.com', 0, '2026-01-12T10:00:00.000Z');

    db.prepare(
      `INSERT INTO user_webhooks (user_id, label, format, url, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(
      alice.id,
      'Discord',
      'discord',
      'https://discord.com/api/webhooks/secret-token-123',
      '2026-01-11T09:00:00.000Z',
    );

    db.prepare(
      `INSERT INTO user_totp (user_id, secret_enc, enabled_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(
      alice.id,
      'enc-secret-alice',
      '2026-01-15T08:00:00.000Z',
      '2026-01-15T07:55:00.000Z',
      '2026-01-15T08:00:00.000Z',
    );
    // Bob has an unconfirmed TOTP row (enabled_at IS NULL) -> should still be 'todo'.
    db.prepare(
      `INSERT INTO user_totp (user_id, secret_enc, enabled_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(
      bob.id,
      'enc-secret-bob',
      null,
      '2026-01-16T07:55:00.000Z',
      '2026-01-16T07:55:00.000Z',
    );

    const linkedSource = createLinkedAccountsSetupSource({ db });
    const localSource = createLocalSetupSource({ db });

    const aliceLinked = await linkedSource.list(alice);
    expect(aliceLinked).toHaveLength(1);
    expect(aliceLinked[0]).toMatchObject({
      id: 'link:seerr',
      serviceSlug: 'seerr',
      label: 'Account linked',
      state: 'done',
      detail: 'alice_seerr',
    });

    const bobLinked = await linkedSource.list(bob);
    expect(bobLinked).toHaveLength(1);
    expect(bobLinked[0]).toMatchObject({
      id: 'link:trackseerr',
      serviceSlug: 'trackseerr',
      label: 'Account linked',
      state: 'done',
      detail: 'bob_ts',
    });

    const aliceLocal = await localSource.list(alice);
    expect(aliceLocal).toEqual([
      {
        id: 'local:ereader',
        serviceSlug: 'homelobby',
        label: 'E-reader added',
        state: 'done',
        detail: '2 devices',
        at: '2026-01-12T10:00:00.000Z',
        action: { type: 'page', target: 'account:ereaders' },
      },
      {
        id: 'local:webhook',
        serviceSlug: 'homelobby',
        label: 'Notifications webhook',
        state: 'done',
        detail: '1 webhook',
        at: '2026-01-11T09:00:00.000Z',
        action: { type: 'page', target: 'account:notifications' },
      },
      {
        id: 'local:totp',
        serviceSlug: 'homelobby',
        label: 'Authenticator app',
        state: 'done',
        detail: null,
        at: '2026-01-15T08:00:00.000Z',
        action: { type: 'page', target: 'account:security' },
      },
    ]);

    // Secrets must never appear in any returned setup item.
    const serializedAlice = JSON.stringify([...aliceLinked, ...aliceLocal]);
    expect(serializedAlice).not.toContain('secret-alice@kindle.com');
    expect(serializedAlice).not.toContain('secret-token-123');
    expect(serializedAlice).not.toContain('enc-secret-alice');

    const bobLocal = await localSource.list(bob);
    expect(bobLocal).toEqual([
      {
        id: 'local:ereader',
        serviceSlug: 'homelobby',
        label: 'E-reader added',
        state: 'todo',
        detail: null,
        at: null,
        action: { type: 'page', target: 'account:ereaders' },
      },
      {
        id: 'local:totp',
        serviceSlug: 'homelobby',
        label: 'Authenticator app',
        state: 'todo',
        detail: null,
        at: null,
        action: { type: 'page', target: 'account:security' },
      },
    ]);
  });

  it('forUser sorts items and reports a failing source as ok:false', async () => {
    const alice = makeUser({ id: 1, username: 'alice' });
    const { log, warnings } = makeLogger();

    const goodSource: SetupSource = {
      id: 'good',
      isConfigured: () => true,
      list: async (): Promise<SetupSourceItem[]> => [
        {
          id: 'd-z',
          serviceSlug: 'svc',
          label: 'Zeta dismissed',
          state: 'dismissed',
          detail: null,
          at: '2026-01-01T00:00:00.000Z',
          action: null,
        },
        {
          id: 'done-b',
          serviceSlug: 'svc',
          label: 'Beta done',
          state: 'done',
          detail: null,
          at: null,
          action: null,
        },
        {
          id: 'todo-b',
          serviceSlug: 'svc',
          label: 'Bravo todo',
          state: 'todo',
          detail: null,
          at: null,
          action: null,
        },
        {
          id: 'done-a',
          serviceSlug: 'svc',
          label: 'Alpha done',
          state: 'done',
          detail: null,
          at: null,
          action: null,
        },
        {
          id: 'todo-a',
          serviceSlug: 'svc',
          label: 'Alpha todo',
          state: 'todo',
          detail: null,
          at: null,
          action: null,
        },
        {
          id: 'd-a',
          serviceSlug: 'svc',
          label: 'Alpha dismissed',
          state: 'dismissed',
          detail: null,
          at: '2026-01-02T00:00:00.000Z',
          action: null,
        },
      ],
    };

    const brokenSource: SetupSource = {
      id: 'broken',
      isConfigured: () => true,
      list: async () => {
        throw new Error('upstream down');
      },
    };

    const slowSource: SetupSource = {
      id: 'slow',
      isConfigured: () => true,
      list: () =>
        new Promise<SetupSourceItem[]>((resolve) => {
          setTimeout(() => resolve([]), 250);
        }),
    };

    const unconfiguredSource: SetupSource = {
      id: 'disabled',
      isConfigured: () => false,
      list: async () => {
        throw new Error('should not run');
      },
    };

    const registry = createSetupSourceRegistry([
      goodSource,
      brokenSource,
      slowSource,
      unconfiguredSource,
    ]);
    const service = createSetupService({ registry, log, timeoutMs: 40 });

    const response = await service.forUser(alice);
    expect(() => UserSetupResponseSchema.parse(response)).not.toThrow();

    expect(response.items.map((i) => `${i.state}:${i.label}`)).toEqual([
      'todo:Alpha todo',
      'todo:Bravo todo',
      'done:Alpha done',
      'done:Beta done',
      'dismissed:Alpha dismissed',
      'dismissed:Zeta dismissed',
    ]);
    expect(response.items.every((i) => i.sourceId === 'good')).toBe(true);

    expect(response.sources).toEqual([
      { id: 'good', ok: true },
      { id: 'broken', ok: false },
      { id: 'slow', ok: false },
    ]);
    expect(warnings).toHaveLength(2);
    expect(warnings.every((w) => w.msg === 'Setup source failed')).toBe(true);
  });

  it('overview counts states per user, lists linked services, caches within the TTL', async () => {
    const db = openTestDb();
    const alice = seedUser(db, 'alice');
    const bob = seedUser(db, 'bob');
    const { log } = makeLogger();

    upsertIdentity(db, {
      userId: alice.id,
      integration: 'seerr',
      externalId: 's-1',
      username: 'alice_s',
    });
    upsertIdentity(db, {
      userId: alice.id,
      integration: 'trackseerr',
      externalId: 't-1',
      username: 'alice_t',
    });

    let onboardingCalls = 0;
    const onboardingSource = createOnboardingSetupSource({
      onboarding: {
        statusFor: async (user) => {
          onboardingCalls += 1;
          if (user.id === alice.id) {
            return [
              { id: 'a.1', serviceSlug: 'plex', title: 'Plexamp', state: 'done', at: null, action: { type: 'guide', guide: 'plexamp' } },
              {
                id: 'a.2',
                serviceSlug: 'plex',
                title: 'Apps',
                state: 'dismissed',
                at: '2026-01-01T00:00:00.000Z',
                action: { type: 'guide', guide: 'plexamp' },
              },
            ];
          }
          return [{ id: 'a.1', serviceSlug: 'plex', title: 'Plexamp', state: 'todo', at: null, action: { type: 'guide', guide: 'plexamp' } }];
        },
      },
    });

    const registry = createSetupSourceRegistry([
      onboardingSource,
      createLinkedAccountsSetupSource({ db }),
      createLocalSetupSource({ db }),
    ]);

    let clock = 1_000;
    const service = createSetupService({
      registry,
      log,
      now: () => clock,
      overviewCacheTtlMs: 60_000,
    });

    const first = await service.overview([alice, bob]);
    expect(() => SetupOverviewResponseSchema.parse(first)).not.toThrow();
    expect(onboardingCalls).toBe(2);

    // Alice: onboarding (1 done, 1 dismissed) + linked-accounts (2 done) + local (2 todo: ereader, totp)
    // Bob: onboarding (1 todo) + linked-accounts (0) + local (2 todo: ereader, totp)
    expect(first.users).toEqual([
      {
        user: { id: alice.id, username: 'alice', thumb: alice.thumb },
        done: 3,
        dismissed: 1,
        todo: 2,
        linkedServices: ['seerr', 'trackseerr'],
      },
      {
        user: { id: bob.id, username: 'bob', thumb: bob.thumb },
        done: 0,
        dismissed: 0,
        todo: 3,
        linkedServices: [],
      },
    ]);

    // Within TTL (and even with reversed user order, cache key is sorted user ids): no extra calls.
    clock += 30_000;
    const cached = await service.overview([bob, alice]);
    expect(onboardingCalls).toBe(2);
    expect(cached).toEqual(first);

    // Past TTL: re-fetches.
    clock += 30_001;
    await service.overview([alice, bob]);
    expect(onboardingCalls).toBe(4);
  });

  it('a fake second integration registered as a SetupSource appears in forUser and overview', async () => {
    const db = openTestDb();
    const alice = seedUser(db, 'alice');
    const { log } = makeLogger();

    const fakeIntegrationSource: SetupSource = {
      id: 'jellyfin-setup',
      isConfigured: () => true,
      list: async (user): Promise<SetupSourceItem[]> => [
        {
          id: `jf:profile:${user.id}`,
          serviceSlug: 'jellyfin',
          label: 'Jellyfin client paired',
          state: 'done',
          detail: 'Apple TV',
          at: '2026-02-01T12:00:00.000Z',
          action: null,
        },
      ],
    };

    const registry = createSetupSourceRegistry([createLocalSetupSource({ db })]);
    registry.register(fakeIntegrationSource);

    const service = createSetupService({ registry, log });

    const userRes = await service.forUser(alice);
    expect(() => UserSetupResponseSchema.parse(userRes)).not.toThrow();
    expect(userRes.sources).toEqual([
      { id: 'homelobby', ok: true },
      { id: 'jellyfin-setup', ok: true },
    ]);
    expect(userRes.items).toContainEqual({
      id: `jf:profile:${alice.id}`,
      sourceId: 'jellyfin-setup',
      serviceSlug: 'jellyfin',
      label: 'Jellyfin client paired',
      state: 'done',
      detail: 'Apple TV',
      at: '2026-02-01T12:00:00.000Z',
      action: null,
    });

    const overviewRes = await service.overview([alice]);
    expect(() => SetupOverviewResponseSchema.parse(overviewRes)).not.toThrow();
    // 1 done (jellyfin-setup) + 2 todo (local ereader, totp)
    expect(overviewRes.users).toEqual([
      {
        user: { id: alice.id, username: 'alice', thumb: alice.thumb },
        done: 1,
        dismissed: 0,
        todo: 2,
        linkedServices: [],
      },
    ]);
  });

  it('setup response items carry the effective action for each source', async () => {
    const db = openTestDb();
    const alice = seedUser(db, 'alice');
    const { log } = makeLogger();

    upsertIdentity(db, {
      userId: alice.id,
      integration: 'seerr',
      externalId: 'seerr-1',
      username: 'alice_seerr',
    });

    const registry = createOnboardingRegistry({ linkHosts: DEFAULT_ONBOARDING_LINK_HOSTS });
    registry.register(tpl({ id: 'svc.guide', action: { type: 'guide', guide: 'plexamp' } }));
    registry.register(tpl({ id: 'svc.overridden' }));
    saveOverride(db, 'svc.overridden', { action: { type: 'guide', guide: 'comic-readers' } });

    const onboarding = createOnboardingService({ registry, db, providers: {}, log });
    const service = createSetupService({
      registry: createSetupSourceRegistry([
        createOnboardingSetupSource({ onboarding }),
        createLinkedAccountsSetupSource({ db }),
        createLocalSetupSource({ db }),
      ]),
      log,
    });

    const response = UserSetupResponseSchema.parse(await service.forUser(alice));
    const actions = Object.fromEntries(response.items.map((i) => [i.id, i.action]));
    expect(actions).toEqual({
      'onboarding:svc.guide': { type: 'guide', guide: 'plexamp' },
      'onboarding:svc.overridden': { type: 'guide', guide: 'comic-readers' },
      'link:seerr': null,
      'local:ereader': { type: 'page', target: 'account:ereaders' },
      'local:totp': { type: 'page', target: 'account:security' },
    });

    db.prepare(
      `INSERT INTO user_webhooks (user_id, label, format, url, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(alice.id, 'Hook', 'discord', 'https://example.com/hook', '2026-01-11T09:00:00.000Z');
    const withWebhook = UserSetupResponseSchema.parse(await service.forUser(alice));
    expect(withWebhook.items.find((i) => i.id === 'local:webhook')?.action).toEqual({
      type: 'page',
      target: 'account:notifications',
    });
  });

  it('a second integration template is listed only while its feature is available', async () => {
    const db = openTestDb();
    const alice = seedUser(db, 'alice');
    const { log } = makeLogger();
    const registry = createOnboardingRegistry({ linkHosts: DEFAULT_ONBOARDING_LINK_HOSTS });
    registry.register(
      tpl({ id: 'fakeint.start', serviceSlug: 'fakeint', featureIds: ['fakeint'] }),
    );

    let configured = false;
    const onboarding = createOnboardingService({
      registry,
      db,
      providers: {},
      log,
      features: { canUse: () => true, anyAvailable: () => configured },
    });
    const service = createSetupService({
      registry: createSetupSourceRegistry([createOnboardingSetupSource({ onboarding })]),
      log,
    });

    expect((await service.forUser(alice)).items).toEqual([]);
    configured = true;
    expect((await service.forUser(alice)).items.map((i) => i.id)).toEqual([
      'onboarding:fakeint.start',
    ]);
  });

  it('the e-reader step is listed only when e-reader delivery is available', async () => {
    const db = openTestDb();
    const alice = seedUser(db, 'alice');
    const asked: string[][] = [];
    let available = false;
    const source = createLocalSetupSource({
      db,
      features: {
        canUse: () => true,
        anyAvailable: (ids) => {
          asked.push([...ids]);
          return available;
        },
      },
    });

    expect((await source.list(alice)).map((i) => i.id)).toEqual(['local:totp']);
    available = true;
    const items = await source.list(alice);
    expect(items.find((i) => i.id === 'local:ereader')).toMatchObject({
      state: 'todo',
      action: { type: 'page', target: 'account:ereaders' },
    });
    expect(asked).toEqual([['ereader_delivery'], ['ereader_delivery']]);
  });

  it('registry rejects invalid ids and duplicates', () => {
    const registry = createSetupSourceRegistry();
    const valid: SetupSource = {
      id: 'valid-source',
      isConfigured: () => true,
      list: async () => [],
    };
    registry.register(valid);
    expect(() => registry.register(valid)).toThrow(/already registered/);
    expect(() =>
      registry.register({ id: 'Bad Source', isConfigured: () => true, list: async () => [] }),
    ).toThrow(/Invalid setup source id/);
  });
});
