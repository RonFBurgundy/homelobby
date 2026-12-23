import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '@homelobby/shared';

const h = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  lastDeps: [] as Array<readonly unknown[] | undefined>,
  effectCursor: 0,
  pending: [] as Array<{ index: number; fn: () => void | (() => void) }>,
  cleanups: [] as Array<(() => void) | undefined>,
  callbackSlots: [] as Array<{ fn: unknown; deps: readonly unknown[] }>,
  callbackCursor: 0,
}));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: <T,>(initial: T): [T, (v: T) => void] => {
      const i = h.cursor++;
      if (!(i in h.slots)) h.slots[i] = initial;
      return [h.slots[i] as T, (v: T) => void (h.slots[i] = v)];
    },
    useRef: <T,>(initial: T): { current: T } => {
      const i = h.cursor++;
      if (!(i in h.slots)) h.slots[i] = { current: initial };
      return h.slots[i] as { current: T };
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]): T => {
      const i = h.callbackCursor++;
      const prev = h.callbackSlots[i];
      if (!prev || prev.deps.some((d, n) => !Object.is(d, deps[n]))) {
        h.callbackSlots[i] = { fn, deps };
      }
      return h.callbackSlots[i]!.fn as T;
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const i = h.effectCursor++;
      const prev = h.lastDeps[i];
      const changed = !prev || !deps || deps.some((d, n) => !Object.is(d, prev[n]));
      if (changed) {
        h.lastDeps[i] = deps;
        h.pending.push({ index: i, fn });
      }
    },
  };
});

vi.mock('../../services', () => ({
  ApiError: class ApiError extends Error {
    readonly status: number;
    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  },
  fetchAuthMe: vi.fn(),
  fetchAuthProviders: vi.fn(),
  startAuth: vi.fn(),
  completeAuth: vi.fn(),
  signInWithCredentials: vi.fn(),
  postLogout: vi.fn(),
  postLogoutAll: vi.fn(),
}));

import {
  ApiError,
  completeAuth,
  fetchAuthMe,
  fetchAuthProviders,
  signInWithCredentials,
  startAuth,
} from '../../services';
import { useAuth, type AuthState } from '../useAuth';

const fetchAuthMeMock = vi.mocked(fetchAuthMe);
const fetchProvidersMock = vi.mocked(fetchAuthProviders);
const startAuthMock = vi.mocked(startAuth);
const completeAuthMock = vi.mocked(completeAuth);
const credentialsMock = vi.mocked(signInWithCredentials);

const USER: AuthUser = {
  id: 1,
  plexUserId: 'plex-1',
  authProvider: 'plex',
  subject: null,
  username: 'alice',
  email: 'alice@example.com',
  thumb: null,
  role: 'user',
};

interface MockWindow {
  sessionStorage: {
    getItem: (key: string) => string | null;
    setItem: (key: string, value: string) => void;
    removeItem: (key: string) => void;
  };
  location: {
    origin: string;
    pathname: string;
    href: string;
    assign: ReturnType<typeof vi.fn>;
  };
  history: {
    replaceState: ReturnType<typeof vi.fn>;
  };
  open: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
}

function createMockWindow(initialUrl = 'https://homelobby.example.com/'): {
  win: MockWindow;
  storage: Map<string, string>;
} {
  const storage = new Map<string, string>();
  const parsed = new URL(initialUrl);
  const location = {
    origin: parsed.origin,
    pathname: parsed.pathname,
    href: parsed.href,
    assign: vi.fn(),
  };
  const win: MockWindow = {
    sessionStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => void storage.set(key, value),
      removeItem: (key) => void storage.delete(key),
    },
    location,
    history: {
      replaceState: vi.fn((_state: unknown, _title: string, nextUrl: string) => {
        const updated = new URL(nextUrl, location.origin);
        location.pathname = updated.pathname;
        location.href = updated.href;
      }),
    },
    open: vi.fn(),
    close: vi.fn(),
  };
  return { win, storage };
}

function renderHook<T>(hook: () => T): {
  result: { current: T };
  rerender: () => void;
  unmount: () => void;
} {
  const result = {} as { current: T };
  const run = () => {
    h.cursor = 0;
    h.effectCursor = 0;
    h.callbackCursor = 0;
    result.current = hook();
    const pending = h.pending.splice(0);
    for (const item of pending) {
      h.cleanups[item.index]?.();
      const cleanup = item.fn();
      h.cleanups[item.index] = typeof cleanup === 'function' ? cleanup : undefined;
    }
  };
  run();
  return {
    result,
    rerender: run,
    unmount: () => {
      for (const cleanup of h.cleanups) cleanup?.();
    },
  };
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('useAuth', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  beforeEach(() => {
    h.slots.length = 0;
    h.lastDeps.length = 0;
    h.pending.length = 0;
    h.cleanups.length = 0;
    h.callbackSlots.length = 0;
    fetchAuthMeMock.mockReset();
    fetchProvidersMock.mockReset();
    fetchProvidersMock.mockResolvedValue({
      providers: [{ id: 'plex', label: 'Plex', kind: 'redirect' }],
    });
    startAuthMock.mockReset();
    completeAuthMock.mockReset();
    credentialsMock.mockReset();
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
    vi.restoreAllMocks();
  });

  it('signInWithPlex never opens a popup and redirects the same tab', async () => {
    const { win, storage } = createMockWindow('https://homelobby.example.com/');
    (globalThis as { window: unknown }).window = win;
    fetchAuthMeMock.mockResolvedValue({ authenticated: false, user: null });
    startAuthMock.mockResolvedValue({
      clientRef: '777',
      pinId: 777,
      code: 'ABCD',
      authUrl: 'https://app.plex.tv/auth#?pin=777',
    });

    const { result, unmount } = renderHook<AuthState>(() => useAuth());
    await flush();

    await result.current.signInWithPlex();

    expect(win.open).not.toHaveBeenCalled();
    expect(startAuthMock).toHaveBeenCalledTimes(1);
    expect(startAuthMock.mock.calls[0]?.[0]).toBe('plex');
    const forwardArg = startAuthMock.mock.calls[0]?.[1]?.forwardUrl ?? '';
    expect(forwardArg).toBe('https://homelobby.example.com/');
    expect(forwardArg).not.toContain('plex_auth_complete');
    expect(win.location.assign).toHaveBeenCalledWith('https://app.plex.tv/auth#?pin=777');
    const stored = JSON.parse(storage.get('homelobby:authPending') ?? '{}') as {
      provider?: string;
      clientRef?: string;
    };
    expect(stored.provider).toBe('plex');
    expect(stored.clientRef).toBe('777');
    unmount();
  });

  it('code sign-in shows the code, never redirects, polls complete and authenticates', async () => {
    const { win, storage } = createMockWindow('https://homelobby.example.com/');
    (globalThis as { window: unknown }).window = win;
    fetchAuthMeMock.mockResolvedValue({ authenticated: false, user: null });
    startAuthMock.mockResolvedValue({
      clientRef: 'qc-ref',
      code: '482913',
      expiresInSeconds: 300,
      instructions: 'Open Settings, then Quick Connect.',
    });
    completeAuthMock
      .mockResolvedValueOnce({ status: 'pending' })
      .mockResolvedValueOnce({ status: 'authenticated', user: USER, csrfToken: 'csrf-qc' });

    const { result, rerender, unmount } = renderHook<AuthState>(() => useAuth());
    await flush();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      await result.current.signInWith('jellyfin-quickconnect');
      rerender();
      expect(result.current.status).toBe('signing_in');
      expect(result.current.codeChallenge).toMatchObject({
        providerId: 'jellyfin-quickconnect',
        code: '482913',
        instructions: 'Open Settings, then Quick Connect.',
      });
      expect(win.location.assign).not.toHaveBeenCalled();
      expect(storage.has('homelobby:authPending')).toBe(false);

      // Code providers poll every 3 seconds (not 2 seconds).
      await vi.advanceTimersByTimeAsync(2000);
      expect(completeAuthMock).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1000);
      expect(completeAuthMock).toHaveBeenCalledTimes(1);
      expect(completeAuthMock).toHaveBeenCalledWith('jellyfin-quickconnect', 'qc-ref');
      await vi.advanceTimersByTimeAsync(3000);
      expect(completeAuthMock).toHaveBeenCalledTimes(2);
      rerender();
      rerender();
      expect(result.current.status).toBe('authenticated');
      expect(result.current.codeChallenge).toBeNull();
    } finally {
      vi.useRealTimers();
    }
    unmount();
  });

  it('cancelling a code sign-in stops polling and clears the code', async () => {
    const { win } = createMockWindow('https://homelobby.example.com/');
    (globalThis as { window: unknown }).window = win;
    fetchAuthMeMock.mockResolvedValue({ authenticated: false, user: null });
    startAuthMock.mockResolvedValue({ clientRef: 'qc-ref', code: '111222', expiresInSeconds: 300 });
    completeAuthMock.mockResolvedValue({ status: 'pending' });

    const { result, rerender, unmount } = renderHook<AuthState>(() => useAuth());
    await flush();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      await result.current.signInWith('jellyfin-quickconnect');
      rerender();
      expect(result.current.codeChallenge?.code).toBe('111222');
      result.current.cancelSignIn();
      rerender();
      rerender();
      expect(result.current.status).toBe('unauthenticated');
      expect(result.current.codeChallenge).toBeNull();
      await vi.advanceTimersByTimeAsync(6000);
      expect(completeAuthMock).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
    unmount();
  });

  it('resumes polling the stored provider on return and authenticates', async () => {
    const { win, storage } = createMockWindow('https://homelobby.example.com/');
    storage.set(
      'homelobby:authPending',
      JSON.stringify({ provider: 'oidc', clientRef: 'ref-888', at: Date.now() }),
    );
    (globalThis as { window: unknown }).window = win;
    fetchAuthMeMock.mockResolvedValue({ authenticated: false, user: null });
    completeAuthMock.mockResolvedValue({
      status: 'authenticated',
      user: USER,
      csrfToken: 'csrf-123',
    });

    const { result, rerender, unmount } = renderHook<AuthState>(() => useAuth());
    await flush();
    await flush();
    rerender();

    expect(completeAuthMock).toHaveBeenCalledWith('oidc', 'ref-888');
    expect(result.current.status).toBe('authenticated');
    expect(result.current.user).toEqual(USER);
    expect(storage.has('homelobby:authPending')).toBe(false);
    unmount();
  });

  it('strips a legacy plex_auth_complete param without closing the window', async () => {
    const { win } = createMockWindow('https://homelobby.example.com/?plex_auth_complete=1');
    (globalThis as { window: unknown }).window = win;
    fetchAuthMeMock.mockResolvedValue({ authenticated: false, user: null });

    const { unmount } = renderHook<AuthState>(() => useAuth());
    await flush();

    expect(win.close).not.toHaveBeenCalled();
    expect(win.history.replaceState).toHaveBeenCalledWith(null, '', '/');
    expect(win.location.href).not.toContain('plex_auth_complete');
    unmount();
  });

  it('lands on the code screen when an identity-provider callback returns with mfa=1', async () => {
    const { win } = createMockWindow('https://homelobby.example.com/?mfa=1');
    (globalThis as { window: unknown }).window = win;
    fetchAuthMeMock.mockResolvedValue({ authenticated: false, user: null });

    const { result, rerender, unmount } = renderHook<AuthState>(() => useAuth());
    await flush();
    rerender();

    expect(win.history.replaceState).toHaveBeenCalledWith(null, '', '/');
    expect(result.current.status).toBe('mfa_required');
    unmount();
  });

  it('startAuth failure surfaces an error', async () => {
    const { win } = createMockWindow('https://homelobby.example.com/');
    (globalThis as { window: unknown }).window = win;
    fetchAuthMeMock.mockResolvedValue({ authenticated: false, user: null });
    startAuthMock.mockRejectedValue(new Error('Plex unreachable'));

    const { result, rerender, unmount } = renderHook<AuthState>(() => useAuth());
    await flush();

    await result.current.signInWithPlex();
    rerender();

    expect(result.current.status).toBe('unauthenticated');
    expect(result.current.error).toBe('Plex unreachable');
    expect(win.location.assign).not.toHaveBeenCalled();
    unmount();
  });

  it('ignores a legacy plexPin entry without crashing or polling', async () => {
    const { win, storage } = createMockWindow('https://homelobby.example.com/');
    storage.set('homelobby:plexPin', JSON.stringify({ pinId: 5, at: Date.now() }));
    (globalThis as { window: unknown }).window = win;
    fetchAuthMeMock.mockResolvedValue({ authenticated: false, user: null });

    const { result, rerender, unmount } = renderHook<AuthState>(() => useAuth());
    await flush();
    rerender();

    expect(completeAuthMock).not.toHaveBeenCalled();
    expect(result.current.status).toBe('unauthenticated');
    unmount();
  });

  it('loads providers and falls back to Plex when the fetch fails', async () => {
    const { win } = createMockWindow('https://homelobby.example.com/');
    (globalThis as { window: unknown }).window = win;
    fetchAuthMeMock.mockResolvedValue({ authenticated: false, user: null });
    fetchProvidersMock.mockRejectedValue(new Error('boom'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const { result, rerender, unmount } = renderHook<AuthState>(() => useAuth());
    await flush();
    rerender();

    expect(warn).toHaveBeenCalled();
    expect(result.current.providersLoading).toBe(false);
    expect(result.current.providers).toEqual([{ id: 'plex', label: 'Plex', kind: 'redirect' }]);
    unmount();
  });

  it('exposes the providers returned by the API', async () => {
    const { win } = createMockWindow('https://homelobby.example.com/');
    (globalThis as { window: unknown }).window = win;
    fetchAuthMeMock.mockResolvedValue({ authenticated: false, user: null });
    fetchProvidersMock.mockResolvedValue({
      providers: [
        { id: 'plex', label: 'Plex', kind: 'redirect' },
        { id: 'jellyfin', label: 'Jellyfin', kind: 'credentials' },
      ],
    });

    const { result, rerender, unmount } = renderHook<AuthState>(() => useAuth());
    await flush();
    rerender();

    expect(result.current.providers.map((p) => p.id)).toEqual(['plex', 'jellyfin']);
    unmount();
  });

  it('credentials sign-in authenticates on success', async () => {
    const { win, storage } = createMockWindow('https://homelobby.example.com/');
    (globalThis as { window: unknown }).window = win;
    fetchAuthMeMock.mockResolvedValue({ authenticated: false, user: null });
    credentialsMock.mockResolvedValue({ status: 'authenticated', user: USER, csrfToken: 'csrf-9' });

    const { result, rerender, unmount } = renderHook<AuthState>(() => useAuth());
    await flush();
    await result.current.signInWithCredentials('jellyfin', 'alice', 'pw');
    rerender();

    expect(credentialsMock).toHaveBeenCalledWith('jellyfin', 'alice', 'pw');
    expect(result.current.status).toBe('authenticated');
    expect(result.current.csrfToken).toBe('csrf-9');
    expect([...storage.values()].join('')).not.toContain('pw');
    unmount();
  });

  it('credentials sign-in maps 401 and 429 to friendly errors', async () => {
    const { win } = createMockWindow('https://homelobby.example.com/');
    (globalThis as { window: unknown }).window = win;
    fetchAuthMeMock.mockResolvedValue({ authenticated: false, user: null });

    const { result, rerender, unmount } = renderHook<AuthState>(() => useAuth());
    await flush();

    credentialsMock.mockRejectedValueOnce(new ApiError('nope', 401));
    await result.current.signInWithCredentials('jellyfin', 'alice', 'bad');
    rerender();
    expect(result.current.status).toBe('unauthenticated');
    expect(result.current.error).toBe('Invalid username or password');

    credentialsMock.mockRejectedValueOnce(new ApiError('slow', 429));
    await result.current.signInWithCredentials('jellyfin', 'alice', 'bad');
    rerender();
    expect(result.current.error).toBe('Too many sign-in attempts. Please wait a moment and try again.');
    unmount();
  });
});
