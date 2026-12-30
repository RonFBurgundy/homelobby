import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FEATURE_IDS } from '@homelobby/shared';
import { isFeatureMet } from '../availability';
import { loadFeatures, reloadFeatures, useFeatures, type UseFeaturesResult } from '../useFeatures';
import { FeaturesProvider, useFeatureAvailable } from '../FeaturesContext';
import { fetchFeatures as realFetchFeatures } from '../../services/api';
import { fetchSeerrHome } from '../../services/seerrApi';
import { fetchMusicForMe } from '../../services/trackseerrApi';
import { fetchAccountSummary } from '../../services/accountApi';
import { fetchBookCollections } from '../../services/collectionsApi';
import {
  FEATURE_REFRESH_THROTTLE_MS,
  notifyFeatureDisabled,
  onFeatureDisabled,
  resetFeatureGate,
} from '../../services/featureGate';
import {
  createDefaultDiscoverRegistry,
  discoverFeatureIds,
  type DiscoverRowProvider,
} from '../../discover';
import { defineLoad } from '../../discover/registry';
import {
  createDefaultPageRegistry,
  isTabVisible as isTabVisibleIn,
  landingTab,
  visibleNavItems as visibleNavItemsIn,
  type PageDef,
} from '../../pages';

vi.mock('../../services', () => ({
  fetchFeatures: vi.fn(() => Promise.reject(new Error('boom'))),
}));

const ALL = Object.values(FEATURE_IDS);
const pageRegistry = createDefaultPageRegistry();
const PAGES = pageRegistry.list();

function visibleNavItems(
  available: ReadonlySet<string>,
  mediaIds: readonly string[],
  role: 'admin' | 'user',
): ReadonlyArray<PageDef> {
  return visibleNavItemsIn(PAGES, available, mediaIds, role);
}

function isTabVisible(tab: string, items: ReadonlyArray<PageDef>): boolean {
  return isTabVisibleIn(tab, items, pageRegistry);
}

function ids(
  available: Iterable<string>,
  mediaIds: readonly string[],
  role: 'admin' | 'user' = 'user',
): string[] {
  return visibleNavItems(new Set(available), mediaIds, role).map((item) => item.id);
}

describe('isFeatureMet', () => {
  it('is met without a requirement, when any listed id is available, never for an empty list', () => {
    const available = new Set(['music']);
    expect(isFeatureMet({}, available)).toBe(true);
    expect(isFeatureMet({ requiresAnyFeature: ['books', 'music'] }, available)).toBe(true);
    expect(isFeatureMet({ requiresAnyFeature: ['books'] }, available)).toBe(false);
    expect(isFeatureMet({ requiresAnyFeature: [] }, new Set(ALL))).toBe(false);
  });
});

describe('visibleNavItems', () => {
  const media = discoverFeatureIds(createDefaultDiscoverRegistry());

  it('derives the built-in media feature ids from the registry', () => {
    expect([...media].sort()).toEqual([
      'audiobooks',
      'books',
      'comics',
      'movies_tv',
      'music',
      'podcasts',
    ]);
  });

  it('shows only always-available tabs with nothing configured', () => {
    expect(ids([], media)).toEqual(['services', 'stats', 'guides']);
  });

  it('hides Status, Upgrades and Issues when their feature is not available', () => {
    const base = [FEATURE_IDS.moviesTv, FEATURE_IDS.status, FEATURE_IDS.upgrades, FEATURE_IDS.issues];
    expect(ids(base, media)).toEqual(['discover', 'requests', 'issues', 'services', 'status', 'stats', 'upgrades', 'guides']);
    expect(ids(base.filter((id) => id !== FEATURE_IDS.status), media)).not.toContain('status');
    expect(ids(base.filter((id) => id !== FEATURE_IDS.upgrades), media)).not.toContain('upgrades');
    expect(ids(base.filter((id) => id !== FEATURE_IDS.issues), media)).not.toContain('issues');
    // Issues still needs a Discover-backed feature on top of its own.
    expect(ids([FEATURE_IDS.issues], media)).not.toContain('issues');
  });

  it('unlocks each feature for exactly its tabs', () => {
    const on = [FEATURE_IDS.status, FEATURE_IDS.upgrades, FEATURE_IDS.issues];
    expect(ids([FEATURE_IDS.moviesTv, ...on], media)).toEqual([
      'discover', 'requests', 'issues', 'services', 'status', 'stats', 'upgrades', 'guides',
    ]);
    expect(ids([FEATURE_IDS.music, ...on], media)).toEqual([
      'discover', 'music', 'requests', 'issues', 'services', 'status', 'stats', 'upgrades', 'guides',
    ]);
    expect(ids([FEATURE_IDS.books, ...on], media)).toEqual([
      'discover', 'books', 'requests', 'issues', 'services', 'status', 'stats', 'upgrades', 'guides',
    ]);
    expect(ids([FEATURE_IDS.audiobooks, ...on], media)).toEqual([
      'discover', 'audiobooks', 'requests', 'issues', 'services', 'status', 'stats', 'upgrades', 'guides',
    ]);
    expect(ids([FEATURE_IDS.audiobooks], media)).not.toContain('books');
    expect(ids([FEATURE_IDS.stats, FEATURE_IDS.status, FEATURE_IDS.upgrades], media)).toEqual([
      'services', 'status', 'stats', 'upgrades', 'guides',
    ]);
    expect(ids([FEATURE_IDS.ereaderDelivery, FEATURE_IDS.status, FEATURE_IDS.upgrades], media)).toEqual([
      'services', 'status', 'stats', 'upgrades', 'guides',
    ]);
  });

  it('lets a fake integration unlock the Discover-backed tabs without editing core', () => {
    const registry = createDefaultDiscoverRegistry();
    const fake: DiscoverRowProvider = {
      id: 'panelarr',
      order: 90,
      requiresAnyFeature: ['panelarr'],
      useProvider: () => ({
        load: defineLoad({ start: () => Promise.resolve(null), apply: () => undefined }),
        configured: false,
        buildRows: () => [],
      }),
    };
    registry.register(fake);
    const mediaIds = discoverFeatureIds(registry);
    expect(mediaIds).toContain('panelarr');
    expect(ids([], mediaIds)).toEqual(['services', 'stats', 'guides']);
    expect(ids(['panelarr', FEATURE_IDS.status, FEATURE_IDS.upgrades, FEATURE_IDS.issues], mediaIds)).toEqual([
      'discover', 'requests', 'issues', 'services', 'status', 'stats', 'upgrades', 'guides',
    ]);
  });
});

describe('landing tab and route guard', () => {
  const media = ['movies_tv'];

  it('lands on discover when visible, otherwise services', () => {
    expect(landingTab(visibleNavItems(new Set(['movies_tv']), media, 'user'))).toBe('discover');
    expect(landingTab(visibleNavItems(new Set(), media, 'user'))).toBe('services');
  });

  it('hides gated tabs but always allows account', () => {
    const items = visibleNavItems(new Set(), media, 'user');
    expect(isTabVisible('books', items)).toBe(false);
    expect(isTabVisible('guides', items)).toBe(true);
    expect(isTabVisible('services', items)).toBe(true);
    expect(isTabVisible('account', items)).toBe(true);
  });
});

describe('Settings tab is admin-only', () => {
  const media = ['movies_tv'];

  it('is shown to admins and absent for users', () => {
    expect(ids([], media, 'admin')).toEqual(['services', 'stats', 'guides', 'settings']);
    expect(ids([], media, 'user')).not.toContain('settings');
  });

  it('is not a visible tab for a user, so a #/settings deep link redirects to the landing tab', () => {
    const items = visibleNavItems(new Set(['movies_tv']), media, 'user');
    expect(isTabVisible('settings', items)).toBe(false);
    expect(landingTab(items)).toBe('discover');
    const adminItems = visibleNavItems(new Set(['movies_tv']), media, 'admin');
    expect(isTabVisible('settings', adminItems)).toBe(true);
  });
});

describe('useFeatures failure', () => {
  it('starts loading and exposes an empty set (fail closed)', () => {
    let result: UseFeaturesResult | null = null;
    function Probe(): null {
      result = useFeatures(true, 1);
      return null;
    }
    renderToStaticMarkup(<Probe />);
    expect(result).not.toBeNull();
    const probed = result as unknown as UseFeaturesResult;
    expect(probed.status).toBe('loading');
    expect(probed.available.size).toBe(0);
  });
});

describe('loadFeatures', () => {
  it('keeps only available ids on success', async () => {
    const state = await loadFeatures(7, () =>
      Promise.resolve({
        features: [
          { id: 'music', available: true },
          { id: 'books', available: false },
        ],
      }),
    );
    expect(state.status).toBe('ready');
    expect(state.userId).toBe(7);
    expect([...state.available]).toEqual(['music']);
  });

  it('fails closed with an empty set when the request fails', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const state = await loadFeatures(7, () => Promise.reject(new Error('down')));
    expect(state.status).toBe('error');
    expect(state.available.size).toBe(0);
    expect(visibleNavItems(state.available, ['movies_tv'], 'user').map((item) => item.id)).toEqual([
      'services',
      'stats',
      'guides',
    ]);
    spy.mockRestore();
  });
});

describe('reloadFeatures (refresh)', () => {
  const current = { userId: 7, status: 'ready' as const, available: new Set(['music']) };

  it('replaces the set with a good answer, keeping the user', async () => {
    const next = await reloadFeatures(current, () =>
      Promise.resolve({ features: [{ id: 'books', available: true }, { id: 'music', available: false }] }),
    );
    expect(next.status).toBe('ready');
    expect(next.userId).toBe(7);
    expect([...next.available]).toEqual(['books']);
  });

  it('keeps the current set, and never reports loading or error, when the reload fails', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const next = await reloadFeatures(current, () => Promise.reject(new Error('down')));
    expect(next).toBe(current);
    expect(next.status).toBe('ready');
    expect([...next.available]).toEqual(['music']);
    spy.mockRestore();
  });

  it('exposes refresh next to retry on the hook result', () => {
    let result: UseFeaturesResult | null = null;
    function Probe(): null {
      result = useFeatures(false, 1);
      return null;
    }
    renderToStaticMarkup(<Probe />);
    expect(typeof (result as UseFeaturesResult | null)?.refresh).toBe('function');
  });
});

describe('FeaturesProvider', () => {
  function Probe({ id }: { readonly id: string }): JSX.Element {
    return <span>{useFeatureAvailable(id) ? 'yes' : 'no'}</span>;
  }

  it('answers from the provided set, and shows everything when none is provided', () => {
    const withSet = (id: string): string =>
      renderToStaticMarkup(
        <FeaturesProvider available={new Set(['music'])}>
          <Probe id={id} />
        </FeaturesProvider>,
      );
    expect(withSet('music')).toBe('<span>yes</span>');
    expect(withSet('issues')).toBe('<span>no</span>');
    expect(renderToStaticMarkup(<Probe id="issues" />)).toBe('<span>yes</span>');
  });
});

describe('a request refused because its feature is off', () => {
  beforeEach(() => resetFeatureGate());

  const refusal = (): Response =>
    new Response(JSON.stringify({ error: 'Feature "music" is disabled', code: 'feature_disabled' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });

  const helpers: ReadonlyArray<readonly [string, (f: typeof fetch) => Promise<unknown>]> = [
    ['api', (f) => realFetchFeatures(f)],
    ['seerr', (f) => fetchSeerrHome(f)],
    ['trackseerr', (f) => fetchMusicForMe(f)],
    ['account', (f) => fetchAccountSummary(f)],
    ['collections', (f) => fetchBookCollections(f)],
  ];

  it.each(helpers)('is turned into one plain error by the %s request helper', async (_name, call) => {
    const listener = vi.fn();
    onFeatureDisabled(listener);
    const fetchImpl = vi.fn(async () => refusal()) as unknown as typeof fetch;
    await expect(call(fetchImpl)).rejects.toMatchObject({
      name: 'ApiError',
      message: 'This feature is turned off',
      status: 403,
      code: 'feature_disabled',
    });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('asks for a refresh at most once per throttle window', () => {
    const listener = vi.fn();
    onFeatureDisabled(listener);
    expect(notifyFeatureDisabled(1_000)).toBe(true);
    expect(notifyFeatureDisabled(1_000 + FEATURE_REFRESH_THROTTLE_MS - 1)).toBe(false);
    expect(notifyFeatureDisabled(1_000 + FEATURE_REFRESH_THROTTLE_MS)).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('stops notifying after unsubscribe', () => {
    const listener = vi.fn();
    const off = onFeatureDisabled(listener);
    off();
    notifyFeatureDisabled(1_000);
    expect(listener).not.toHaveBeenCalled();
  });

  it('leaves every other 403 and error alone', async () => {
    const listener = vi.fn();
    onFeatureDisabled(listener);
    const forbidden = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'Admin only' }), { status: 403 }),
    ) as unknown as typeof fetch;
    await expect(realFetchFeatures(forbidden)).rejects.toMatchObject({ message: 'Admin only', status: 403 });
    const wrongCode = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'nope', code: 'other' }), { status: 403 }),
    ) as unknown as typeof fetch;
    await expect(realFetchFeatures(wrongCode)).rejects.toMatchObject({ message: 'nope' });
    const notJson = vi.fn(async () => new Response('Forbidden', { status: 403 })) as unknown as typeof fetch;
    await expect(realFetchFeatures(notJson)).rejects.toMatchObject({ status: 403 });
    expect(listener).not.toHaveBeenCalled();
  });
});
