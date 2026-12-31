import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FEATURE_IDS } from '@homelobby/shared';
import {
  ACCOUNT_SECTION_DISCOVER,
  createAccountPanelRegistry,
  createDefaultAccountPanels,
  createDefaultAccountSections,
  panelsWithData,
  parsePanelData,
  type AccountPanelDef,
  type AccountSectionRenderProps,
  type PanelSchema,
  type AccountPanelPlacement,
} from '../../account';
import { reapplySaved, withIntegrationData } from '../../account/summaryState';
import { runPanelAction, runPanelSave, SESSION_TOKEN_MISSING } from '../../account/panelActions';
import { AccountPanels } from '../views/account/AccountPanels';
import { MusicConcertsTab } from '../views/account/MusicConcertsTab';
import { SeerrDiscoveryPanel } from '../views/account/SeerrDiscoveryPanel';
import { SeerrNotificationsPanel } from '../views/account/SeerrNotificationsPanel';
import {
  loadTrackseerrNotificationSettings,
  TrackseerrNotificationsPanel,
  TrackseerrNotificationsView,
} from '../views/account/TrackseerrNotificationsPanel';
import { TrackseerrStatusPanel } from '../views/account/TrackseerrStatusPanel';
import { ALL_FEATURES } from './all-features';

const PANEL_BASE = { csrfToken: null, userId: 1, reload: () => undefined, notify: () => undefined };
const PANEL_PROPS = { ...PANEL_BASE, updateData: () => undefined };

/** A hand-written schema: the frontend has no Zod of its own, and panels only need `safeParse`. */
const COMICS_SCHEMA: PanelSchema<{ unread: number }> = {
  safeParse(data) {
    if (typeof data === 'object' && data !== null && 'unread' in data && typeof data.unread === 'number') {
      return { success: true, data: { unread: data.unread } };
    }
    return { success: false, error: { issues: [{ path: ['unread'], code: 'invalid_type' }] } };
  },
};

function comicsPanel(placement: AccountPanelPlacement, extra: Partial<AccountPanelDef> = {}): AccountPanelDef {
  const id = extra.id ?? `comics.${placement}`;
  return {
    id,
    integration: 'comics',
    placement,
    order: 5,
    requiresAnyFeature: ['comics'],
    render: ({ data }) => {
      const parsed = parsePanelData(id, COMICS_SCHEMA, data);
      return parsed ? <p>comics {placement}: {parsed.unread} unread</p> : null;
    },
    ...extra,
  };
}

function renderPanels(
  registry: ReturnType<typeof createAccountPanelRegistry>,
  placement: AccountPanelPlacement,
  available: ReadonlySet<string>,
  integrations: Record<string, unknown>,
): string {
  return renderToStaticMarkup(
    <AccountPanels
      registry={registry}
      placement={placement}
      available={available}
      integrations={integrations}
      updateIntegrationData={() => undefined}
      {...PANEL_BASE}
    />,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('account panel registry', () => {
  it('shows a fake comics panel in both placements, only when available and when its data is present', () => {
    const registry = createAccountPanelRegistry();
    registry.register(comicsPanel('profile'));
    registry.register(comicsPanel('notifications'));
    const withComics = new Set(['comics']);

    for (const placement of ['profile', 'notifications'] as const) {
      expect(renderPanels(registry, placement, withComics, { comics: { unread: 3 } })).toContain(
        `comics ${placement}: 3 unread`,
      );
      // Feature not available: hidden even though the data is there.
      expect(renderPanels(registry, placement, new Set<string>(), { comics: { unread: 3 } })).toBe('');
      // Feature available but the integration sent nothing.
      expect(renderPanels(registry, placement, withComics, {})).toBe('');
    }
    // A panel renders only in its own placement.
    expect(renderPanels(registry, 'profile', withComics, { comics: { unread: 1 } })).not.toContain('notifications:');
  });

  it('renders nothing for malformed data and logs that once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const registry = createAccountPanelRegistry();
    registry.register(comicsPanel('profile', { id: 'comics.bad' }));
    const bad = { comics: { unread: 'lots' } };
    expect(renderPanels(registry, 'profile', new Set(['comics']), bad)).toBe('');
    expect(parsePanelData('comics.bad', COMICS_SCHEMA, bad.comics)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('comics.bad');
    expect(JSON.stringify(warn.mock.calls[0])).not.toContain('lots');
  });

  it('orders by `order`, hands each panel only its own integration data, and rejects duplicates', () => {
    const registry = createAccountPanelRegistry();
    const seen: unknown[] = [];
    const spy = (id: string, integration: string, order: number): AccountPanelDef => ({
      id,
      integration,
      placement: 'profile',
      order,
      render: ({ data }) => {
        seen.push(data);
        return <i>{id}</i>;
      },
    });
    registry.register(spy('b', 'beta', 20));
    registry.register(spy('a', 'alpha', 10));
    expect(() => registry.register(spy('a', 'alpha', 1))).toThrow(/already/);
    const entries = panelsWithData(registry, 'profile', new Set<string>(), { alpha: 1, beta: 2, gamma: 3 });
    expect(entries.map((e) => e.def.id)).toEqual(['a', 'b']);
    renderPanels(registry, 'profile', new Set<string>(), { alpha: 1, beta: 2, gamma: 3 });
    expect(seen).toEqual([1, 2]);
  });
  it('includes standalone panels even when summary.integrations has no payload for them', () => {
    const registry = createAccountPanelRegistry();
    registry.register({
      id: 'self.fetching',
      integration: 'self',
      placement: 'notifications',
      order: 1,
      standalone: true,
      render: ({ data }) => <p>standalone:{String(data)}</p>,
    });
    const entries = panelsWithData(registry, 'notifications', new Set<string>(), {});
    expect(entries.map((e) => e.def.id)).toEqual(['self.fetching']);
    expect(renderPanels(registry, 'notifications', new Set<string>(), {})).toContain('standalone:undefined');
  });
});

describe('built-in panels', () => {
  const seerrData = {
    quota: null,
    notifications: {
      emailEnabled: true,
      discordEnabled: true,
      discordIds: '123',
      telegramEnabled: false,
      webPushEnabled: false,
      notificationTypes: {},
    },
  };
  const trackseerrData = {
    requiresUserAuth: false,
    accountLinked: true,
    username: 'alice',
    role: 'user',
    quota: null,
    autoApprove: null,
    scrobbles: null,
    location: null,
  };

  it('registers the five panels in profile, notifications, and discover', () => {
    const registry = createDefaultAccountPanels();
    const ids = (placement: AccountPanelPlacement): string[] =>
      registry.list(placement, ALL_FEATURES).map((d) => d.id);
    expect(ids('notifications')).toEqual([
      'apprise.tags',
      'seerr.notifications',
      'trackseerr.notifications',
    ]);
    expect(ids('discover')).toEqual(['seerr.discovery']);
    expect(ids('profile')).toEqual(['trackseerr.status']);
    expect(ids('notifications').concat(ids('discover'), ids('profile'))).toHaveLength(5);
  });

  it('hides each integration\'s feature-gated panels while its feature is unavailable', () => {
    const registry = createDefaultAccountPanels();
    const none = new Set<string>();
    expect(registry.list('notifications', none).map((d) => d.id)).toEqual(['apprise.tags']);
    expect(registry.list('discover', none)).toEqual([]);
    expect(registry.list('profile', none)).toEqual([]);
    expect(registry.list('notifications', new Set([FEATURE_IDS.moviesTv])).map((d) => d.id)).toEqual([
      'apprise.tags',
      'seerr.notifications',
    ]);
    expect(registry.list('discover', new Set([FEATURE_IDS.moviesTv])).map((d) => d.id)).toEqual([
      'seerr.discovery',
    ]);
    expect(registry.list('profile', new Set([FEATURE_IDS.music])).map((d) => d.id)).toEqual(['trackseerr.status']);
  });

  it('Seerr notifications panel shows the same toggles, values and save button', () => {
    const html = renderToStaticMarkup(<SeerrNotificationsPanel data={seerrData} {...PANEL_PROPS} />);
    expect(html).toContain('Movies &amp; TV (Seerr)');
    for (const label of ['Email notifications', 'Discord notifications', 'Telegram notifications', 'Web push notifications']) {
      expect(html).toContain(label);
    }
    expect(html).toContain('Discord user ID');
    expect(html).toContain('value="123"');
    expect(html).toContain('Save Seerr notifications');
    expect(html).toMatch(/name="seerrEmailEnabled"[^>]*checked/);
  });

  it('Seerr notifications panel explains when Seerr has no settings for the user', () => {
    const html = renderToStaticMarkup(
      <SeerrNotificationsPanel data={{ quota: null, notifications: null }} {...PANEL_PROPS} />,
    );
    expect(html).toContain('Seerr notification settings are unavailable for your account.');
    expect(html).not.toContain('Save Seerr notifications');
  });

  it('Seerr notifications panel renders nothing for a payload it cannot read', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(renderToStaticMarkup(<SeerrNotificationsPanel data={{ nope: true }} {...PANEL_PROPS} />)).toBe('');
  });

  it('Seerr discovery panel keeps its heading and inputs', () => {
    const html = renderToStaticMarkup(<SeerrDiscoveryPanel data={seerrData} {...PANEL_PROPS} />);
    expect(html).toContain('Movies &amp; TV discovery');
    expect(html).toContain('name="seerrRegion"');
    expect(html).toContain('name="seerrOriginalLanguage"');
  });

  it('Discover tab renders Seerr discovery panel and Notifications tab does not', () => {
    const sections = createDefaultAccountSections();
    const panels = createDefaultAccountPanels();
    const discoverSection = sections.get(ACCOUNT_SECTION_DISCOVER);
    const notificationsSection = sections.get('notifications');
    expect(discoverSection?.label).toBe('Discover');
    const renderProps = {
      summary: {
        user: { id: 1, plexId: 'p', username: 'alice', email: null, thumb: null, role: 'user' },
        integrations: { seerr: seerrData },
        quotas: [],
      },
      account: {
        reload: () => undefined,
        notify: () => undefined,
        updateIntegrationData: () => undefined,
      },
      csrfToken: 'csrf',
      userId: 1,
      availableFeatures: ALL_FEATURES,
      panels,
    } as unknown as AccountSectionRenderProps;
    const discoverHtml = renderToStaticMarkup(<>{discoverSection?.render(renderProps)}</>);
    const notificationsHtml = renderToStaticMarkup(<>{notificationsSection?.render(renderProps)}</>);
    expect(discoverHtml).toContain('Movies &amp; TV discovery');
    expect(notificationsHtml).not.toContain('Movies &amp; TV discovery');
  });

  it('TrackSeerr status panel shows the account, the role and the gateway-user warning', () => {
    const html = renderToStaticMarkup(<TrackseerrStatusPanel data={trackseerrData} {...PANEL_PROPS} />);
    expect(html).toContain('TrackSeerr music status');
    expect(html).toContain('alice');
    expect(html).toContain('user');
    expect(html).not.toContain('require a non-admin Plex gateway user');
    const warned = renderToStaticMarkup(
      <TrackseerrStatusPanel data={{ ...trackseerrData, requiresUserAuth: true }} {...PANEL_PROPS} />,
    );
    expect(warned).toContain('Per-user TrackSeerr settings require a non-admin Plex gateway user.');
  });

  it('TrackSeerr notifications panel says it needs a gateway user, without waiting for a fetch', () => {
    const html = renderToStaticMarkup(
      <TrackseerrNotificationsPanel data={{ ...trackseerrData, requiresUserAuth: true }} {...PANEL_PROPS} />,
    );
    expect(html).toContain('Music (TrackSeerr)');
    expect(html).toContain('Per-user TrackSeerr notification settings require a non-admin Plex gateway user.');
  });

  it('TrackSeerr notifications panel shows a loading skeleton until its own fetch settles', () => {
    const html = renderToStaticMarkup(<TrackseerrNotificationsPanel data={trackseerrData} {...PANEL_PROPS} />);
    expect(html).toContain('aria-label="Loading music notification settings"');
    expect(html).toContain('min-h-[16rem]');
    expect(html).not.toContain('No configurable TrackSeerr events found.');
  });

  describe('TrackSeerr notifications view (loaded)', () => {
    const noopAsync = (): Promise<boolean> => Promise.resolve(true);
    const view = (over: Partial<Parameters<typeof TrackseerrNotificationsView>[0]> = {}): string =>
      renderToStaticMarkup(
        <TrackseerrNotificationsView
          loaded
          requiresUserAuth={false}
          prefs={[]}
          channels={[]}
          saving={false}
          onSavePrefs={noopAsync}
          onAddChannel={noopAsync}
          onRemoveChannel={noopAsync}
          onTestChannel={() => Promise.resolve(null)}
          {...over}
        />,
      );

    it('shows the empty message, the channel form and no Save Prefs button', () => {
      const html = view();
      expect(html).toContain('No configurable TrackSeerr events found.');
      expect(html).toContain('Delivery channels');
      expect(html).toContain('Add channel');
      expect(html).toContain('Test channel');
      expect(html).not.toContain('Save prefs');
    });

    it('lists preferences and channels', () => {
      const html = view({
        prefs: [{ event: 'request_approved', inApp: true, external: false }],
        channels: [{ id: 'c1', name: 'Family', type: 'discord' }] as never,
      });
      expect(html).toContain('request_approved');
      expect(html).toContain('In-App');
      expect(html).toContain('External');
      expect(html).toContain('Save prefs');
      expect(html).toContain('Family');
      expect(html).toContain('aria-label="Delete Family"');
    });
  });

  it('Music tab says TrackSeerr is not configured when it sent nothing, and the gateway-user note when asked', () => {
    const tab = (data: unknown): string =>
      renderToStaticMarkup(<MusicConcertsTab userId={7} data={data} csrfToken={null} notify={() => undefined} updateData={() => undefined} />);
    expect(tab(undefined)).toContain('TrackSeerr is not configured on this server.');
    expect(tab({ ...trackseerrData, requiresUserAuth: true })).toContain(
      'Per-user TrackSeerr scrobbling and concert location settings require a non-admin Plex gateway user.',
    );
    const full = tab(trackseerrData);
    expect(full).toContain('Music scrobbling');
    expect(full).toContain('Concert location');
    expect(full).toContain('No concert location configured yet.');
  });
});

describe('loadTrackseerrNotificationSettings', () => {
  const prefs = { configured: true, items: [{ event: 'e', inApp: true, external: true }] };
  const channels = { configured: true, items: [{ id: '1', name: 'n', type: 'discord' }] };

  it('returns both lists', async () => {
    const out = await loadTrackseerrNotificationSettings({
      prefs: vi.fn(async () => prefs),
      channels: vi.fn(async () => channels),
    } as never);
    expect(out.prefs).toHaveLength(1);
    expect(out.channels).toHaveLength(1);
    expect(out.requiresUserAuth).toBe(false);
  });

  it('keeps one list when the other fails, logs the failure, and flags a gateway-user requirement', async () => {
    const warn = vi.fn();
    const out = await loadTrackseerrNotificationSettings(
      {
        prefs: vi.fn(async () => {
          throw new Error('down');
        }),
        channels: vi.fn(async () => ({ ...channels, requiresUserAuth: true })),
      } as never,
      warn,
    );
    expect(out.prefs).toEqual([]);
    expect(out.channels).toHaveLength(1);
    expect(out.requiresUserAuth).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('runPanelAction', () => {
  function harness(csrfToken: string | null = 'tok') {
    const notices: unknown[] = [];
    const saving: boolean[] = [];
    return {
      notices,
      saving,
      base: {
        csrfToken,
        notify: (n: unknown) => notices.push(n),
        setSaving: (s: boolean) => saving.push(s),
        isMounted: () => true,
        failure: 'Failed to do it.',
      },
    };
  }

  it('refuses without a session token and never calls the request', async () => {
    const h = harness(null);
    const run = vi.fn();
    const out = await runPanelAction({ ...h.base, run, done: () => ({ kind: 'success', message: 'ok' }) });
    expect(out).toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(h.notices).toEqual([{ kind: 'error', message: SESSION_TOKEN_MISSING }]);
  });

  it('shows saving around the request and the success message after it', async () => {
    const h = harness();
    const out = await runPanelAction({
      ...h.base,
      run: async (token) => `saved with ${token}`,
      done: () => ({ kind: 'success', message: 'Saved.' }),
    });
    expect(out).toBe('saved with tok');
    expect(h.saving).toEqual([true, false]);
    expect(h.notices).toEqual([{ kind: 'success', message: 'Saved.' }]);
  });

  it('turns a thrown error into its message, or the fallback when it has none', async () => {
    const h = harness();
    const done = () => ({ kind: 'success' as const, message: 'x' });
    expect(
      await runPanelAction({ ...h.base, run: async () => { throw new Error('Nope'); }, done }),
    ).toBeNull();
    expect(
      await runPanelAction({ ...h.base, run: async () => { throw 'plain'; }, done }),
    ).toBeNull();
    expect(h.notices).toEqual([
      { kind: 'error', message: 'Nope' },
      { kind: 'error', message: 'Failed to do it.' },
    ]);
    expect(h.saving).toEqual([true, false, true, false]);
  });

  it('lets the caller turn a resolved result into an error banner (a failed test send)', async () => {
    const h = harness();
    const out = await runPanelAction({
      ...h.base,
      run: async () => ({ ok: false, message: 'Test notification failed.' }),
      done: (r) => (r.ok ? { kind: 'success', message: 'sent' } : { kind: 'error', message: r.message }),
    });
    expect(out).toEqual({ ok: false, message: 'Test notification failed.' });
    expect(h.notices).toEqual([{ kind: 'error', message: 'Test notification failed.' }]);
  });

  it('does not touch local state after the component unmounted, but still reports', async () => {
    const h = harness();
    await runPanelAction({
      ...h.base,
      isMounted: () => false,
      run: async () => 1,
      done: () => ({ kind: 'success', message: 'Saved.' }),
    });
    expect(h.saving).toEqual([true]);
    expect(h.notices).toHaveLength(1);
  });
});

describe('keeping saved data', () => {
  const summary = (integrations: Record<string, unknown>) => ({
    user: { id: 1, plexId: 'p', username: 'alice', email: null, thumb: null, role: 'user' as const },
    quotas: [],
    integrations,
  });
  const loaded = summary({ alpha: { v: 'old' }, beta: { v: 'untouched' } });

  it('a save replaces only its own integration, so a remount from the state shows the saved value', () => {
    const next = withIntegrationData(loaded, 'alpha', { v: 'saved' });
    expect(next?.integrations.alpha).toEqual({ v: 'saved' });
    expect(next?.integrations.beta).toBe(loaded.integrations.beta);
    expect(loaded.integrations.alpha).toEqual({ v: 'old' });
    expect(next?.user).toBe(loaded.user);
  });

  it('keeps no summary when none is loaded yet', () => {
    expect(withIntegrationData(null, 'alpha', { v: 1 })).toBeNull();
  });

  it('a slow reload that started before a save does not overwrite the saved value', () => {
    const staleReload = summary({ alpha: { v: 'old' }, beta: { v: 'newer from reload' } });
    const merged = reapplySaved(staleReload, { alpha: { v: 'saved' } });
    expect(merged.integrations.alpha).toEqual({ v: 'saved' });
    expect(merged.integrations.beta).toEqual({ v: 'newer from reload' });
    expect(reapplySaved(staleReload, {})).toBe(staleReload);
  });

  it('a failed save stores nothing, a successful one stores the confirmed value', async () => {
    const stored: unknown[] = [];
    const base = {
      csrfToken: 'tok',
      notify: () => undefined,
      setSaving: () => undefined,
      isMounted: () => true,
      done: () => ({ kind: 'success' as const, message: 'ok' }),
      failure: 'failed',
    };
    const failed = await runPanelSave({ ...base, run: async () => { throw new Error('no'); } }, (v) => stored.push(v));
    const noToken = await runPanelSave({ ...base, csrfToken: null, run: async () => 'x' }, (v) => stored.push(v));
    expect([failed, noToken, stored]).toEqual([false, false, []]);
    const ok = await runPanelSave({ ...base, run: async () => ({ v: 'confirmed' }) }, (v) => stored.push(v));
    expect([ok, stored]).toEqual([true, [{ v: 'confirmed' }]]);
  });

  it('each panel\'s updateData is bound to its own integration, so panels of one integration share the update', () => {
    const calls: Array<[string, unknown]> = [];
    const registry = createAccountPanelRegistry();
    const captured: Record<string, (next: unknown) => void> = {};
    for (const [id, integration] of [['p1', 'alpha'], ['p2', 'alpha'], ['p3', 'beta']] as const) {
      registry.register({
        id,
        integration,
        placement: 'profile',
        order: 1,
        render: ({ updateData }) => {
          captured[id] = updateData;
          return null;
        },
      });
    }
    renderToStaticMarkup(
      <AccountPanels
        registry={registry}
        placement="profile"
        available={new Set<string>()}
        integrations={{ alpha: 1, beta: 2 }}
        updateIntegrationData={(integration, next) => calls.push([integration, next])}
        {...PANEL_BASE}
      />,
    );
    captured.p1?.('a');
    captured.p2?.('b');
    captured.p3?.('c');
    expect(calls).toEqual([['alpha', 'a'], ['alpha', 'b'], ['beta', 'c']]);
  });
});

describe('the account page shell names no integration', () => {
  // Plex is the sign-in identity the page shows, not an integration, so it is exempt here.
  const NAMES =
    /apprise|seerr|tautulli|shelfmark|jellyfin|sonarr|radarr|lidarr|audiobookshelf|hardcover|calibre|comics|kindle|kobo/i;
  const FILES = [
    '../views/account/ProfileTab.tsx',
    '../views/account/NotificationsTab.tsx',
    '../views/account/AccountPanels.tsx',
    '../views/AccountView.tsx',
    '../../hooks/useAccount.ts',
    '../../account/types.ts',
    '../../account/panels.ts',
    '../../account/summaryState.ts',
  ];

  it.each(FILES)('%s', (file) => {
    expect(readFileSync(new URL(file, import.meta.url), 'utf8')).not.toMatch(NAMES);
  });
});
