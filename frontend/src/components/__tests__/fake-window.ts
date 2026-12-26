import { vi, type Mock } from 'vitest';

interface FakeEntry {
  state: unknown;
  hash: string;
}

type Listener = (event: { type: string }) => void;

export interface FakeWindow {
  readonly entries: FakeEntry[];
  readonly index: () => number;
  readonly historyLength: () => number;
  readonly backSpy: Mock<() => void>;
  readonly goSpy: Mock<(delta: number) => void>;
  readonly pushSpy: Mock<(state: unknown, title: string, url?: string | null) => void>;
  readonly replaceSpy: Mock<(state: unknown, title: string, url?: string | null) => void>;
  readonly dispatch: (type: string) => void;
  /** Resolves after queued history traversals (popstate delivery is async, as in browsers). */
  readonly flush: () => Promise<void>;
  readonly currentHash: () => string;
  readonly currentState: () => unknown;
}

function hashOf(url: string): string {
  const at = url.indexOf('#');
  return at < 0 ? '' : url.slice(at);
}

/** Minimal window.history/location stand-in (the suite runs in the node environment). */
export function installFakeWindow(initialHash = '', initialState: unknown = null): FakeWindow {
  const entries: FakeEntry[] = [{ state: initialState, hash: initialHash }];
  let index = 0;
  const listeners = new Map<string, Set<Listener>>();

  const dispatch = (type: string): void => {
    for (const listener of [...(listeners.get(type) ?? [])]) {
      listener({ type });
    }
  };

  const traverse = (delta: number): void => {
    queueMicrotask(() => {
      const target = Math.max(0, Math.min(entries.length - 1, index + delta));
      if (target === index) return;
      index = target;
      dispatch('popstate');
    });
  };

  const pushSpy = vi.fn((state: unknown, _title: string, url?: string | null) => {
    entries.splice(index + 1);
    entries.push({ state, hash: hashOf(url ?? '') });
    index = entries.length - 1;
  });
  const replaceSpy = vi.fn((state: unknown, _title: string, url?: string | null) => {
    entries[index] = { state, hash: url === undefined || url === null ? entries[index]?.hash ?? '' : hashOf(url) };
  });
  const backSpy = vi.fn(() => traverse(-1));
  const goSpy = vi.fn((delta: number) => traverse(delta));

  const fake = {
    history: {
      get state(): unknown {
        return entries[index]?.state ?? null;
      },
      pushState: pushSpy,
      replaceState: replaceSpy,
      back: backSpy,
      go: goSpy,
    },
    location: {
      pathname: '/',
      get hash(): string {
        return entries[index]?.hash ?? '';
      },
      get search(): string {
        return '';
      },
      get href(): string {
        return `http://localhost/${entries[index]?.hash ?? ''}`;
      },
    },
    addEventListener: (type: string, listener: Listener): void => {
      const set = listeners.get(type) ?? new Set<Listener>();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, listener: Listener): void => {
      listeners.get(type)?.delete(listener);
    },
  };
  vi.stubGlobal('window', fake);

  return {
    entries,
    index: () => index,
    historyLength: () => entries.length,
    backSpy,
    goSpy,
    pushSpy,
    replaceSpy,
    dispatch,
    flush: () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
    currentHash: () => entries[index]?.hash ?? '',
    currentState: () => entries[index]?.state ?? null,
  };
}
