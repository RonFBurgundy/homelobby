import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { FEATURE_IDS } from '@homelobby/shared';
import { isFeatureMet } from '../availability';
import { loadFeatures, useFeatures, type UseFeaturesResult } from '../useFeatures';
import {
  createDefaultDiscoverRegistry,
  discoverFeatureIds,
  type DiscoverRowProvider,
} from '../../discover';
import { defineLoad } from '../../discover/registry';
import { isTabVisible, landingTab, visibleNavItems } from '../../components/layout';

vi.mock('../../services', () => ({
  fetchFeatures: vi.fn(() => Promise.reject(new Error('boom'))),
}));

const ALL = Object.values(FEATURE_IDS);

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
    expect([...media].sort()).toEqual(['audiobooks', 'books', 'movies_tv', 'music']);
  });

  it('shows exactly Services, Status and Upgrades with nothing configured', () => {
    expect(ids([], media)).toEqual(['services', 'status', 'upgrades']);
  });

  it('unlocks each feature for exactly its tabs', () => {
    expect(ids([FEATURE_IDS.moviesTv], media)).toEqual([
      'discover', 'requests', 'issues', 'services', 'status', 'upgrades',
    ]);
    expect(ids([FEATURE_IDS.music], media)).toEqual([
      'discover', 'music', 'requests', 'issues', 'services', 'status', 'upgrades',
    ]);
    expect(ids([FEATURE_IDS.books], media)).toEqual([
      'discover', 'books', 'requests', 'issues', 'services', 'status', 'upgrades',
    ]);
    expect(ids([FEATURE_IDS.audiobooks], media)).toContain('books');
    expect(ids([FEATURE_IDS.stats], media)).toEqual(['services', 'status', 'stats', 'upgrades']);
    expect(ids([FEATURE_IDS.ereaderDelivery], media)).toEqual([
      'services', 'status', 'upgrades', 'guides',
    ]);
  });

  it('lets a fake integration unlock the Discover-backed tabs without editing core', () => {
    const registry = createDefaultDiscoverRegistry();
    const fake: DiscoverRowProvider = {
      id: 'comics',
      order: 90,
      requiresAnyFeature: ['comics'],
      useProvider: () => ({
        load: defineLoad({ start: () => Promise.resolve(null), apply: () => undefined }),
        configured: false,
        buildRows: () => [],
      }),
    };
    registry.register(fake);
    const mediaIds = discoverFeatureIds(registry);
    expect(mediaIds).toContain('comics');
    expect(ids([], mediaIds)).toEqual(['services', 'status', 'upgrades']);
    expect(ids(['comics'], mediaIds)).toEqual([
      'discover', 'requests', 'issues', 'services', 'status', 'upgrades',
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
    expect(isTabVisible('guides', items)).toBe(false);
    expect(isTabVisible('services', items)).toBe(true);
    expect(isTabVisible('account', items)).toBe(true);
  });
});

describe('Settings tab is admin-only', () => {
  const media = ['movies_tv'];

  it('is shown to admins and absent for users', () => {
    expect(ids([], media, 'admin')).toEqual(['services', 'status', 'upgrades', 'settings']);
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
      'services', 'status', 'upgrades',
    ]);
    spy.mockRestore();
  });
});
