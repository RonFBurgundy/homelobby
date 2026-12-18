import { afterEach, describe, expect, it, vi } from 'vitest';
import { FEATURE_IDS } from '@homelobby/shared';
import { createDefaultDiscoverRegistry, filterDiscoverRegistry, unavailableFilterRedirect } from '../../discover';
import { installFakeWindow, type FakeWindow } from './fake-window';
import {
  HOME_ROUTE,
  applyLanding,
  initHistory,
  navigate,
  parseRoute,
  setHomeRoute,
  subscribe,
} from '../../navigation';
import { resetLayersForTests } from '../../navigation/layers';

let win: FakeWindow;
const mounted: Array<() => void> = [];

/** Mirrors App: on every route change, a Discover filter the server has no service for is redirected. */
function mountApp(hash: string, available: ReadonlySet<string>): void {
  win = installFakeWindow(hash);
  initHistory(hash);
  setHomeRoute(HOME_ROUTE);
  const registry = filterDiscoverRegistry(createDefaultDiscoverRegistry(), available);
  const check = (): void => {
    // As App does: a hashless home entry gets the landing route.
    applyLanding(HOME_ROUTE);
    const redirect = unavailableFilterRedirect(parseRoute(win.currentHash()), registry);
    if (redirect) navigate(redirect);
  };
  const off = subscribe(check);
  window.addEventListener('popstate', check);
  check();
  mounted.push(() => {
    off();
    window.removeEventListener('popstate', check);
  });
}

afterEach(() => {
  for (const stop of mounted.splice(0)) stop();
  setHomeRoute(HOME_ROUTE);
  resetLayersForTests();
  vi.unstubAllGlobals();
});

describe('unavailableFilterRedirect', () => {
  const registry = filterDiscoverRegistry(
    createDefaultDiscoverRegistry(),
    new Set([FEATURE_IDS.moviesTv]),
  );

  it('redirects only a Discover filter the registry lacks', () => {
    expect(unavailableFilterRedirect({ tab: 'discover', filter: 'music' }, registry)).toEqual({
      tab: 'discover',
      filter: 'all',
    });
    expect(unavailableFilterRedirect({ tab: 'discover', filter: 'movies' }, registry)).toBeNull();
    expect(unavailableFilterRedirect({ tab: 'discover', filter: 'all' }, registry)).toBeNull();
    expect(unavailableFilterRedirect({ tab: 'books', filter: 'all' }, registry)).toBeNull();
    expect(
      unavailableFilterRedirect(
        { tab: 'discover', filter: 'all', browse: { sourceId: 'x', entityId: '1' } },
        registry,
      ),
    ).toBeNull();
  });
});

describe('route to an unavailable Discover filter', () => {
  it('ends on #/discover without keeping an entry that traps Back', async () => {
    mountApp('#/discover/music', new Set([FEATURE_IDS.moviesTv]));
    await win.flush();
    expect(win.currentHash()).toBe('#/discover');
    expect(win.index()).toBe(0);
    win.backSpy();
    await win.flush();
    expect(win.index()).toBe(0);
    expect(win.currentHash()).toBe('#/discover');
  });

  it('steps back to the home entry when the filter is reached from inside the app', async () => {
    mountApp('#/discover', new Set([FEATURE_IDS.moviesTv]));
    navigate({ tab: 'discover', filter: 'music' });
    await win.flush();
    // The pushed entry is popped, not kept: the current entry is the home entry again.
    expect(win.currentHash()).toBe('#/discover');
    expect(win.index()).toBe(0);
    win.backSpy();
    await win.flush();
    expect(win.index()).toBe(0);
    expect(win.currentHash()).toBe('#/discover');
  });

  it('keeps an available filter route', async () => {
    mountApp('#/discover/movies', new Set([FEATURE_IDS.moviesTv]));
    await win.flush();
    expect(win.currentHash()).toBe('#/discover/movies');
  });
});
