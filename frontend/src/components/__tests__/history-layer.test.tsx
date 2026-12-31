import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeWindow, type FakeWindow } from './fake-window';

type EffectFn = () => void | (() => void);

const harness = vi.hoisted(() => {
  interface Slot {
    deps?: ReadonlyArray<unknown>;
    cleanup?: void | (() => void);
  }
  const state = {
    refs: [] as Array<{ current: unknown }>,
    slots: [] as Slot[],
    pending: [] as Array<() => void>,
    refIdx: 0,
    effIdx: 0,
  };
  return state;
});

vi.mock('react', () => ({
  useRef: (initial: unknown) => {
    const i = harness.refIdx;
    harness.refIdx += 1;
    harness.refs[i] ??= { current: initial };
    return harness.refs[i];
  },
  useEffect: (fn: EffectFn, deps: ReadonlyArray<unknown>) => {
    const i = harness.effIdx;
    harness.effIdx += 1;
    const slot = (harness.slots[i] ??= {});
    const changed = !slot.deps || slot.deps.some((dep, k) => !Object.is(dep, deps[k]));
    if (!changed) return;
    harness.pending.push(() => {
      if (typeof slot.cleanup === 'function') slot.cleanup();
      slot.deps = deps;
      slot.cleanup = fn();
    });
  },
}));

import { useHistoryLayer } from '../../hooks/useHistoryLayer';
import { HOME_ROUTE, applyLanding, initHistory, navigate, pushSubRoute, subscribe } from '../../navigation';
import { resetLayersForTests } from '../../navigation/layers';

/** Tiny stand-in for one mounted component calling the hook. */
class Mounted {
  private readonly refs: Array<{ current: unknown }> = [];
  private readonly slots: Array<{ deps?: ReadonlyArray<unknown>; cleanup?: void | (() => void) }> = [];

  render(open: boolean, onClose: () => void): void {
    harness.refs = this.refs;
    harness.slots = this.slots;
    harness.refIdx = 0;
    harness.effIdx = 0;
    harness.pending = [];
    useHistoryLayer(open, onClose);
    for (const run of harness.pending) run();
  }

  unmount(): void {
    for (const slot of this.slots) {
      if (typeof slot.cleanup === 'function') slot.cleanup();
      slot.cleanup = undefined;
      slot.deps = undefined;
    }
  }
}

let win: FakeWindow;
const startHistory = (hash: string): void => {
  win = installFakeWindow(hash);
  initHistory(hash);
  // As App does once the landing page is known; a no-op when the URL names a page.
  applyLanding(HOME_ROUTE);
};

beforeEach(() => {
  resetLayersForTests();
});
afterEach(() => {
  resetLayersForTests();
  vi.unstubAllGlobals();
});

describe('navigate()', () => {
  it('startup at home just tags the entry', () => {
    startHistory('');
    expect(win.historyLength()).toBe(1);
    expect(win.currentHash()).toBe('#/discover');
  });

  it('deep link gets home underneath so Back lands on home', async () => {
    startHistory('#/requests');
    expect(win.historyLength()).toBe(2);
    // The home entry below a deep link is hashless; the landing page fills it in on arrival.
    expect(win.entries[0]?.hash).toBe('');
    expect(win.currentHash()).toBe('#/requests');
    win.backSpy();
    await win.flush();
    expect(win.currentHash()).toBe('');
    applyLanding(HOME_ROUTE);
    expect(win.currentHash()).toBe('#/discover');
  });

  it('legacy #/movies deep link is canonicalised', () => {
    startHistory('#/movies');
    expect(win.entries[0]?.hash).toBe('');
    expect(win.currentHash()).toBe('#/discover/movies');
  });

  it('does not re-run on reload when the entry is already tagged', () => {
    win = installFakeWindow('#/stats', { hl: 'page' });
    initHistory('#/stats');
    expect(win.historyLength()).toBe(1);
  });

  it('home -> tab pushes, tab -> tab replaces, tab -> home goes back', async () => {
    startHistory('');
    const seen = vi.fn();
    const off = subscribe(seen);

    navigate({ tab: 'requests', filter: 'all' });
    expect(win.historyLength()).toBe(2);
    expect(win.currentHash()).toBe('#/requests');
    expect(seen).toHaveBeenCalledTimes(1);

    navigate({ tab: 'issues', filter: 'all' });
    expect(win.historyLength()).toBe(2);
    expect(win.currentHash()).toBe('#/issues');

    navigate(HOME_ROUTE);
    await win.flush();
    expect(win.currentHash()).toBe('#/discover');
    expect(win.index()).toBe(0);
    off();
  });

  it('home -> filter pushes and filter -> all goes back; filter -> tab replaces', async () => {
    startHistory('');
    navigate({ tab: 'discover', filter: 'music' });
    expect(win.currentHash()).toBe('#/discover/music');
    expect(win.historyLength()).toBe(2);
    navigate({ tab: 'discover', filter: 'tv' });
    expect(win.historyLength()).toBe(2);
    navigate({ tab: 'requests', filter: 'all' });
    expect(win.historyLength()).toBe(2);
    navigate(HOME_ROUTE);
    await win.flush();
    expect(win.index()).toBe(0);
  });

  it('navigating to the current route is a no-op for history', () => {
    startHistory('');
    navigate(HOME_ROUTE);
    expect(win.pushSpy).toHaveBeenCalledTimes(0);
    expect(win.backSpy).not.toHaveBeenCalled();
  });

  it('navigating home from a sub route pops it instead of leaving an extra home entry', async () => {
    startHistory('');
    pushSubRoute('#/discover/browse/seerr-networks/213');
    expect(win.historyLength()).toBe(2);
    win.replaceSpy.mockClear();
    navigate(HOME_ROUTE);
    await win.flush();
    expect(win.backSpy).toHaveBeenCalledTimes(1);
    expect(win.index()).toBe(0);
    expect(win.currentHash()).toBe('#/discover');
    expect(win.replaceSpy).not.toHaveBeenCalledWith(
      { hl: 'home' },
      '',
      '#/discover',
    );
  });

  it('pushSubRoute pushes a sub entry', () => {
    startHistory('');
    navigate({ tab: 'account', filter: 'all' });
    pushSubRoute('#/account');
    expect(win.historyLength()).toBe(3);
    expect(win.currentState()).toEqual({ hl: 'sub' });
  });
});

describe('useHistoryLayer', () => {
  it('opening pushes a same-URL entry and popstate closes the layer', async () => {
    startHistory('');
    const onClose = vi.fn();
    const modal = new Mounted();
    modal.render(false, onClose);
    expect(win.historyLength()).toBe(1);

    modal.render(true, onClose);
    expect(win.historyLength()).toBe(2);
    expect(win.currentHash()).toBe('#/discover');

    win.backSpy();
    await win.flush();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(win.index()).toBe(0);
  });

  it('closing through the UI calls history.back once and does not re-close', async () => {
    startHistory('');
    const onClose = vi.fn();
    const modal = new Mounted();
    modal.render(true, onClose);
    win.backSpy.mockClear();

    modal.render(false, onClose);
    await win.flush();
    expect(win.backSpy).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(win.index()).toBe(0);
    expect(win.currentHash()).toBe('#/discover');
  });

  it('nested layers close one per Back, top first', async () => {
    startHistory('');
    const closeA = vi.fn();
    const closeB = vi.fn();
    const a = new Mounted();
    const b = new Mounted();
    a.render(true, closeA);
    b.render(true, closeB);
    expect(win.historyLength()).toBe(3);

    win.backSpy();
    await win.flush();
    expect(closeB).toHaveBeenCalledTimes(1);
    expect(closeA).not.toHaveBeenCalled();

    win.backSpy();
    await win.flush();
    expect(closeA).toHaveBeenCalledTimes(1);
    expect(win.index()).toBe(0);
  });

  it('unmounting while open drops the entry', async () => {
    startHistory('');
    const onClose = vi.fn();
    const modal = new Mounted();
    modal.render(true, onClose);
    modal.unmount();
    await win.flush();
    expect(win.index()).toBe(0);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('always calls the latest onClose', async () => {
    startHistory('');
    const first = vi.fn();
    const second = vi.fn();
    const modal = new Mounted();
    modal.render(true, first);
    modal.render(true, second);
    win.backSpy();
    await win.flush();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('a remount in the same tick (StrictMode) reuses the entry', async () => {
    startHistory('');
    const modal = new Mounted();
    modal.render(true, vi.fn());
    modal.unmount();
    modal.render(true, vi.fn());
    await win.flush();
    expect(win.historyLength()).toBe(2);
    expect(win.index()).toBe(1);
  });

  it('navigating with a layer open unwinds the layer and then routes', async () => {
    startHistory('');
    const onClose = vi.fn();
    const menu = new Mounted();
    menu.render(true, onClose);

    navigate({ tab: 'requests', filter: 'all' });
    menu.render(false, onClose); // the app closes the menu in the same handler
    await win.flush();

    expect(win.currentHash()).toBe('#/requests');
    expect(win.historyLength()).toBe(2);
    expect(win.entries[0]?.hash).toBe('#/discover');
    expect(win.goSpy).toHaveBeenCalledTimes(1);
    expect(win.backSpy).not.toHaveBeenCalled();
  });

  it('Back from a page with a modal open closes the modal first, then goes home', async () => {
    startHistory('');
    navigate({ tab: 'requests', filter: 'all' });
    const onClose = vi.fn();
    const modal = new Mounted();
    modal.render(true, onClose);

    win.backSpy();
    await win.flush();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(win.currentHash()).toBe('#/requests');

    win.backSpy();
    await win.flush();
    expect(win.currentHash()).toBe('#/discover');
  });
});
