import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeWindow, type FakeWindow } from './fake-window';
import {
  HOME_ROUTE,
  initHistory,
  navigate,
  parseRoute,
  setHomeRoute,
  subscribe,
  type NavRoute,
} from '../../navigation';
import { resetLayersForTests } from '../../navigation/layers';

const SERVICES: NavRoute = { tab: 'services', filter: 'all' };
const HIDDEN = new Set(['discover', 'books', 'stats', 'music', 'requests', 'issues', 'guides']);

let win: FakeWindow;
const mounted: Array<() => void> = [];

/** Mirrors App: on every route change, a hidden tab is replaced by the landing route. */
function mountApp(hash: string, homeVisible: boolean): { stop: () => void; showDiscover: () => void } {
  win = installFakeWindow(hash);
  initHistory(hash);
  let visible = homeVisible;
  setHomeRoute(visible ? HOME_ROUTE : SERVICES);
  const check = (): void => {
    const route = parseRoute(win.currentHash());
    if (!visible && HIDDEN.has(route.tab)) navigate(SERVICES);
  };
  const off = subscribe(check);
  const onPop = (): void => check();
  window.addEventListener('popstate', onPop);
  check();
  mounted.push(() => {
    off();
    window.removeEventListener('popstate', onPop);
  });
  return {
    showDiscover: () => {
      visible = true;
      setHomeRoute(HOME_ROUTE);
    },
    stop: () => {
      off();
      window.removeEventListener('popstate', onPop);
    },
  };
}

afterEach(() => {
  for (const stop of mounted.splice(0)) stop();
  setHomeRoute(HOME_ROUTE);
  resetLayersForTests();
  vi.unstubAllGlobals();
});

describe('configurable home route', () => {
  it('replaces the hidden Discover entry in place when it loads at #/discover', () => {
    mountApp('#/discover', false);
    expect(win.historyLength()).toBe(1);
    expect(win.currentHash()).toBe('#/services');
    expect(win.currentState()).toEqual({ hl: 'home' });
  });

  it('lets Back leave the app after a deep link to a hidden tab', async () => {
    mountApp('#/stats', false);
    await win.flush();
    expect(win.currentHash()).toBe('#/services');
    expect(win.index()).toBe(0);
    expect(win.historyLength()).toBeLessThanOrEqual(2);
    win.backSpy();
    await win.flush();
    expect(win.index()).toBe(0);
    expect(win.currentHash()).toBe('#/services');
  });

  it('reaches Services without an extra entry for a hidden deep link', async () => {
    mountApp('#/books', false);
    await win.flush();
    expect(win.currentHash()).toBe('#/services');
    expect(win.index()).toBe(0);
    expect(win.historyLength()).toBeLessThanOrEqual(2);
  });

  it('does not bounce between Status and Services on Back', async () => {
    mountApp('#/discover', false);
    navigate({ tab: 'status', filter: 'all' });
    expect(win.historyLength()).toBe(2);
    navigate(SERVICES);
    await win.flush();
    expect(win.currentHash()).toBe('#/services');
    expect(win.index()).toBe(0);
    win.backSpy();
    await win.flush();
    expect(win.index()).toBe(0);
    expect(win.currentHash()).toBe('#/services');
  });

  it('adds no entry when home changes back to Discover and Discover is opened', () => {
    const app = mountApp('#/discover', false);
    expect(win.currentHash()).toBe('#/services');
    app.showDiscover();
    navigate(HOME_ROUTE);
    expect(win.historyLength()).toBe(1);
    expect(win.currentHash()).toBe('#/discover');
  });
});
