import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SeerrMediaItem, WatchlistResponse } from '@homelobby/shared';

const mockState = vi.hoisted(() => ({
  toastError: vi.fn(),
  postLogout: vi.fn<(csrf: string) => Promise<void>>(),
  sharedWatchlist: null as {
    readonly items: readonly SeerrMediaItem[];
    readonly provider: WatchlistResponse['provider'] | null;
    readonly relink: WatchlistResponse['relink'];
    readonly loaded: boolean;
    readonly reload: () => Promise<void>;
  } | null,
}));

vi.mock('../../../actions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../actions')>();
  return {
    ...actual,
    useSharedWatchlist: () => mockState.sharedWatchlist,
  };
});

vi.mock('../../../components/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../components/ui')>();
  return {
    ...actual,
    useToast: () => ({
      success: vi.fn(),
      error: mockState.toastError,
      info: vi.fn(),
    }),
  };
});

vi.mock('../../../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/api')>();
  return {
    ...actual,
    postLogout: (csrf: string) => mockState.postLogout(csrf),
  };
});

import { DEFAULT_DISCOVER_PROVIDERS } from '../../defaultProviders';
import type { DiscoverHostContext } from '../../registryTypes';
import { buildWatchlistRows, useWatchlistRow, type WatchlistRowState } from '../watchlist';

const ITEM: SeerrMediaItem = {
  id: 603,
  mediaType: 'movie',
  title: 'The Matrix',
  overview: '',
  releaseDate: '1999-03-31',
  posterUrl: null,
  voteAverage: 8.2,
  status: 'unknown',
};

function findButtonByText(node: ReactNode, label: string): ReactElement<{ onClick?: () => void }> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButtonByText(child, label);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<{ children?: ReactNode; onClick?: () => void }>(node)) {
    return null;
  }
  if (node.type === 'button' && node.props.children === label) {
    return node;
  }
  return findButtonByText(node.props.children, label);
}

describe('buildWatchlistRows', () => {
  it('returns no rows when the watchlist is empty and relink is null', () => {
    const actions = { openSeerrDetail: vi.fn(), signInAgain: vi.fn() };
    expect(buildWatchlistRows([], { id: 'x', label: 'Acme', synced: true }, null, actions)).toEqual([]);
    expect(buildWatchlistRows([], null, null, actions)).toEqual([]);
  });

  it('renders one row with the relink notice and Sign in again button when relink is set and watchlist is empty', () => {
    const signInAgain = vi.fn();
    const rows = buildWatchlistRows([], { id: 'local', label: 'Local', synced: false }, { label: 'Acme' }, {
      openSeerrDetail: vi.fn(),
      signInAgain,
    });
    expect(rows).toHaveLength(1);
    const element = rows[0]!.render(true, vi.fn());
    const html = renderToStaticMarkup(element);
    expect(html).toContain('Sign in with Acme again to keep your watchlist synced');
    expect(html).toContain('Sign in again');

    const button = findButtonByText(element, 'Sign in again');
    expect(button).not.toBeNull();
    button?.props.onClick?.();
    expect(signInAgain).toHaveBeenCalledTimes(1);
  });

  it('renders both the relink notice and cards when relink is set and items are present', () => {
    const rows = buildWatchlistRows(
      [ITEM],
      { id: 'local', label: 'Local', synced: false },
      { label: 'Acme' },
      { openSeerrDetail: vi.fn(), signInAgain: vi.fn() },
    );
    expect(rows).toHaveLength(1);
    const html = renderToStaticMarkup(rows[0]!.render(true, vi.fn()));
    expect(html).toContain('Sign in with Acme again to keep your watchlist synced');
    expect(html).toContain('Sign in again');
    expect(html).toContain('The Matrix');
  });

  it('uses the synced provider label when provider.synced is true', () => {
    const actions = { openSeerrDetail: vi.fn(), signInAgain: vi.fn() };
    const rows = buildWatchlistRows([ITEM], { id: 'x', label: 'Acme', synced: true }, null, actions);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      key: 'seerr_watchlist',
      title: 'Your Acme watchlist',
    });
  });

  it('uses the local title when provider is local or null', () => {
    const actions = { openSeerrDetail: vi.fn(), signInAgain: vi.fn() };
    const localRows = buildWatchlistRows([ITEM], { id: 'local', label: 'Local', synced: false }, null, actions);
    expect(localRows).toHaveLength(1);
    expect(localRows[0]).toMatchObject({
      key: 'seerr_watchlist',
      title: 'Your watchlist',
    });

    const nullRows = buildWatchlistRows([ITEM], null, null, actions);
    expect(nullRows).toHaveLength(1);
    expect(nullRows[0]).toMatchObject({
      key: 'seerr_watchlist',
      title: 'Your watchlist',
    });
  });
});

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function makeHostContext(csrfToken: string | null): DiscoverHostContext {
  return {
    active: true,
    isAdmin: false,
    csrfToken,
    userId: 1,
    username: 'alice',
    reloadTick: 0,
    filter: 'all',
    savedLayout: [],
    quickQuery: '',
    onNavigate: vi.fn(),
    setFilter: vi.fn(),
    openDetail: vi.fn(),
    closeDetail: vi.fn(),
    recentScopeFor: () => null,
  };
}

describe('watchlistProvider signInAgain and fallback', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    mockState.toastError.mockReset();
    mockState.postLogout.mockReset();
    mockState.sharedWatchlist = null;
  });

  function clickSignInAgain(csrfToken: string | null): void {
    const provider = DEFAULT_DISCOVER_PROVIDERS.find((p) => p.id === 'watchlist');
    if (!provider) throw new Error('watchlistProvider not found');
    mockState.sharedWatchlist = {
      items: [],
      provider: { id: 'local', label: 'Local', synced: false },
      relink: { label: 'Acme' },
      loaded: true,
      reload: async () => undefined,
    };

    let rows: ReturnType<typeof buildWatchlistRows> = [];
    function Probe(): null {
      const instance = provider!.useProvider(makeHostContext(csrfToken));
      rows = instance.buildRows({
        ...makeHostContext(csrfToken),
        view: () => {
          throw new Error('unexpected view');
        },
      });
      return null;
    }

    renderToStaticMarkup(<Probe />);
    expect(rows).toHaveLength(1);
    const element = rows[0]!.render(true, vi.fn());
    const button = findButtonByText(element, 'Sign in again');
    expect(button).not.toBeNull();
    button?.props.onClick?.();
  }

  it('shows an error toast and does not reload when postLogout fails', async () => {
    const assign = vi.fn();
    vi.stubGlobal('window', { location: { assign } });
    mockState.postLogout.mockRejectedValueOnce(new Error('Network down'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    clickSignInAgain('csrf-1');
    await flush();

    expect(mockState.postLogout).toHaveBeenCalledWith('csrf-1');
    expect(mockState.toastError).toHaveBeenCalledWith("Couldn't sign you out — try again");
    expect(assign).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalled();
  });

  it('shows an error toast and does not call postLogout or reload when csrfToken is missing', async () => {
    const assign = vi.fn();
    vi.stubGlobal('window', { location: { assign } });

    clickSignInAgain(null);
    await flush();

    expect(mockState.postLogout).not.toHaveBeenCalled();
    expect(mockState.toastError).toHaveBeenCalledWith("Couldn't sign you out — try again");
    expect(assign).not.toHaveBeenCalled();
  });

  it('redirects to / after postLogout succeeds', async () => {
    const assign = vi.fn();
    vi.stubGlobal('window', { location: { assign } });
    mockState.postLogout.mockResolvedValueOnce(undefined);

    clickSignInAgain('csrf-1');
    await flush();

    expect(mockState.postLogout).toHaveBeenCalledWith('csrf-1');
    expect(mockState.toastError).not.toHaveBeenCalled();
    expect(assign).toHaveBeenCalledWith('/');
  });

  it('falls back to its own fetchWatchlist when rendered outside TitleActionsProvider', async () => {
    const relinkResponse: WatchlistResponse = {
      provider: { id: 'local', label: 'Local', synced: false },
      items: [ITEM],
      totalResults: 1,
      relink: null,
    };
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify(relinkResponse), { status: 200 }));

    let rowState!: WatchlistRowState;
    function FallbackProbe(): null {
      rowState = useWatchlistRow();
      return null;
    }
    renderToStaticMarkup(<FallbackProbe />);
    const res = await rowState.load.start();
    expect(fetchSpy).toHaveBeenCalledWith('/api/watchlist', expect.objectContaining({ method: 'GET' }));
    expect(res).toEqual(relinkResponse);
  });
});
