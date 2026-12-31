import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeWindow, type FakeWindow } from './fake-window';
import {
  HOME_ROUTE,
  applyLanding,
  initHistory,
  navigate,
  setHomeRoute,
  subscribe,
  type NavRoute,
} from '../../navigation';
import { resetLayersForTests } from '../../navigation/layers';

const REQUESTS: NavRoute = { tab: 'requests', filter: 'all' };

let win: FakeWindow;

afterEach(() => {
  setHomeRoute(HOME_ROUTE);
  resetLayersForTests();
  vi.unstubAllGlobals();
});

describe('opening without a page in the URL', () => {
  it('marks the entry home and leaves the URL hashless', () => {
    win = installFakeWindow('');
    initHistory('');
    expect(win.historyLength()).toBe(1);
    expect(win.currentHash()).toBe('');
    expect(win.currentState()).toEqual({ hl: 'home' });
  });

  it('applyLanding replaces the entry in place and notifies', () => {
    win = installFakeWindow('');
    initHistory('');
    const listener = vi.fn();
    const off = subscribe(listener);
    applyLanding(REQUESTS);
    off();
    expect(win.historyLength()).toBe(1);
    expect(win.pushSpy).not.toHaveBeenCalled();
    expect(win.currentHash()).toBe('#/requests');
    expect(win.currentState()).toEqual({ hl: 'home' });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('applyLanding does nothing when the URL already names a page', () => {
    win = installFakeWindow('#/status');
    initHistory('#/status');
    const listener = vi.fn();
    const off = subscribe(listener);
    const replaceCalls = win.replaceSpy.mock.calls.length;
    applyLanding(REQUESTS);
    off();
    expect(win.currentHash()).toBe('#/status');
    expect(win.replaceSpy.mock.calls.length).toBe(replaceCalls);
    expect(listener).not.toHaveBeenCalled();
  });

  it('navigating from the landing page pushes, and Back returns to it', async () => {
    win = installFakeWindow('');
    initHistory('');
    setHomeRoute(REQUESTS);
    applyLanding(REQUESTS);
    navigate({ tab: 'status', filter: 'all' });
    expect(win.historyLength()).toBe(2);
    navigate(REQUESTS);
    await win.flush();
    expect(win.currentHash()).toBe('#/requests');
    expect(win.historyLength()).toBe(2);
  });
});

describe('a deep link', () => {
  it('keeps its page with a hashless home entry below it', async () => {
    win = installFakeWindow('#/status');
    initHistory('#/status');
    expect(win.historyLength()).toBe(2);
    expect(win.entries[0]).toEqual({ state: { hl: 'home' }, hash: '' });
    expect(win.currentHash()).toBe('#/status');
    expect(win.currentState()).toEqual({ hl: 'page' });
    window.history.back();
    await win.flush();
    expect(win.currentHash()).toBe('');
    applyLanding(REQUESTS);
    expect(win.currentHash()).toBe('#/requests');
    expect(win.historyLength()).toBe(2);
  });

  it('?guide= still opens Guides, with a hashless home entry below', () => {
    win = installFakeWindow('');
    // App maps a `?guide=` link to #/guides before calling initHistory.
    initHistory('#/guides');
    expect(win.currentHash()).toBe('#/guides');
    expect(win.entries[0]?.hash).toBe('');
    expect(win.historyLength()).toBe(2);
  });
});
