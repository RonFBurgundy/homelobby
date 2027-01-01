// @vitest-environment happy-dom
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FEATURE_IDS } from '@homelobby/shared';
import { TitleActionsRoot } from '../../../actions';
import { getDefaultDiscoverSections } from '../../../discover';
import { FeaturesProvider } from '../../../features';
import { resetLayersForTests } from '../../../navigation/layers';
import type { PageContext } from '../../../pages';
import '../../../pages/builtin';
import { typeKey } from '../../../test/discoverKeys';
import { renderWithProviders, stubFetch } from '../../../test/dom';
import { RoutedDiscover } from '../../../test/routedDiscover';

const FEATURES: ReadonlySet<string> = new Set<string>([FEATURE_IDS.moviesTv, FEATURE_IDS.books]);

const PAGE_CONTEXT: PageContext = {
  user: { id: 7, username: 'sam', role: 'user' },
  isAdmin: false,
  csrfToken: 'csrf',
  availableFeatures: FEATURES,
  featureKey: 'k',
  navigate: vi.fn(),
  refreshFeatures: vi.fn(),
  refreshAppInfo: vi.fn(),
  filter: 'all',
  status: {
    available: false,
    state: {
      overview: null,
      statusByServiceId: new Map(),
      loading: false,
      refreshing: false,
      error: null,
      refreshNow: () => Promise.resolve(),
    },
  },
  initialSearch: '',
  pageState: { get: () => undefined, set: () => undefined },
};

const WATCHLIST = {
  provider: { id: 'acme', label: 'Acme', synced: false },
  items: [
    {
      id: 11,
      mediaType: 'movie',
      title: 'Arrival',
      overview: '',
      releaseDate: null,
      posterUrl: null,
      voteAverage: null,
      status: 'unknown',
    },
  ],
  totalResults: 1,
  relink: null,
};

function mount() {
  stubFetch({
    'GET /api/account/discover-layout': { rows: [] },
    'GET /api/watchlist': WATCHLIST,
    'GET /api/saved': { items: [] },
  });
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  return renderWithProviders(
    <FeaturesProvider available={FEATURES}>
      <TitleActionsRoot csrfToken="csrf" userId={7} isAdmin={false} navigate={vi.fn()}>
        <RoutedDiscover
          active
          isAdmin={false}
          csrfToken="csrf"
          userId={7}
          availableFeatures={FEATURES}
          onNavigate={vi.fn()}
          pageContext={PAGE_CONTEXT}
          sections={getDefaultDiscoverSections()}
        />
      </TitleActionsRoot>
    </FeaturesProvider>,
  );
}

const hash = (): string => window.location.hash;
const at = (expected: string): Promise<void> => vi.waitFor(() => expect(hash()).toBe(expected));
const eye = (): HTMLElement => screen.getByRole('button', { name: /^(Filters|View options|Genres)/ });
const popover = (): HTMLElement | null => screen.queryByRole('dialog', { name: /^(Filters|Genres)/ });
/** Lets a traversal that should not happen have its chance to. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30));

beforeEach(() => {
  resetLayersForTests();
  window.history.replaceState(null, '', '/#/discover');
});

afterEach(() => {
  cleanup();
  resetLayersForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Back after "See all"', () => {
  it('returns to Saved, then to the feed before it', async () => {
    const { user } = mount();
    await user.click(screen.getByRole('button', { name: 'Saved' }));
    await at('#/discover/all/saved');
    await user.click(
      await screen.findByRole('button', { name: 'See all — Movies watchlist' }),
    );
    await at('#/discover/movies/watchlist');

    window.history.back();
    await at('#/discover/all/saved');
    expect(await screen.findByRole('region', { name: 'Movies watchlist' })).toBeTruthy();

    window.history.back();
    await at('#/discover');
  });
});

describe('the eye owns a history entry', () => {
  it('closes on Back without changing the page', async () => {
    const { user } = mount();
    await user.click(typeKey('Movies'));
    await at('#/discover/movies');
    await user.click(eye());
    expect(popover()).toBeTruthy();

    window.history.back();
    await vi.waitFor(() => expect(popover()).toBeNull());
    expect(hash()).toBe('#/discover/movies');

    // One more Back leaves the page, so the popover left no stray entry.
    window.history.back();
    await at('#/discover');
  });

  it('hands over to Customize rows, and Back closes that and stays on All', async () => {
    const { user } = mount();
    await user.click(eye());
    await user.click(
      within(popover() as HTMLElement).getByRole('button', { name: 'Customize rows…' }),
    );
    expect(await screen.findByRole('dialog', { name: 'Customize Discover rows' })).toBeTruthy();
    expect(popover()).toBeNull();
    await settle();
    expect(screen.getByRole('dialog', { name: 'Customize Discover rows' })).toBeTruthy();

    window.history.back();
    await vi.waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Customize Discover rows' })).toBeNull(),
    );
    expect(hash()).toBe('#/discover');
  });

  it('closes when a type key is tapped, and navigates once', async () => {
    const { user } = mount();
    await user.click(eye());
    expect(popover()).toBeTruthy();

    await user.click(typeKey('Movies'));
    await at('#/discover/movies');
    expect(popover()).toBeNull();
    await settle();
    expect(hash()).toBe('#/discover/movies');

    window.history.back();
    await at('#/discover');
  });
});
