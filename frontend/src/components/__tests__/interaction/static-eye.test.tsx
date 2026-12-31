// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { Newspaper } from 'lucide-react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TitleActionsProvider } from '../../../actions';
import { createDefaultDiscoverRegistry, type DiscoverRegistry } from '../../../discover';
import { clearMusicOnboardingCache } from '../../../discover/providers/music';
import { FeaturesProvider } from '../../../features';
import { libraryFormatsStore } from '../../../hooks/useLibraryFormats';
import { DiscoverWithTypeKeys, typeKey } from '../../../test/discoverKeys';
import { renderWithProviders, stubFetch, type FetchRoutes } from '../../../test/dom';
import { openViewOptions } from '../../../test/viewOptions';
import { IssuesView } from '../../views/IssuesView';
import { SavedView } from '../../views/SavedView';
import { ServicesView } from '../../views/ServicesView';
import { ALL_FEATURES } from '../all-features';

const never = (): Promise<Response> => new Promise<Response>(() => undefined);

const PATHS: Record<string, unknown> = {
  '/api/banners': { banners: [] },
  '/api/taste/sources': { sources: [] },
  '/api/account/discover-layout': { rows: [] },
  '/api/stats/footer': { stats: [] },
  '/api/requests/recent': { items: [] },
  '/api/requests/media/home': {
    configured: true,
    rows: [{ key: 'movies', title: 'Popular movies', feed: 'movies', items: [] }],
  },
  '/api/requests/media/genres/movie': {
    configured: true,
    mediaType: 'movie',
    genres: [{ id: 28, name: 'Action' }],
  },
  '/api/requests/media/genres/tv': {
    configured: true,
    mediaType: 'tv',
    genres: [{ id: 18, name: 'Drama' }],
  },
  '/api/comics/recent': {
    configured: true,
    items: [
      {
        id: 'c1',
        sourceId: 'kavita-1',
        libraryId: '1',
        title: 'Saga',
        summary: '',
        publisher: 'Image',
        status: 'Ongoing',
        genres: ['Sci-Fi'],
        authors: [],
        bookCount: 1,
        coverUrl: null,
      },
    ],
  },
  '/api/podcasts/recent-episodes': { configured: true, items: [] },
};

/** Holds every request until released, so a feed can be seen while its data is pending. */
function gatedFetch(paths: Record<string, unknown> = PATHS): () => void {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const routes: FetchRoutes = {};
  for (const [path, body] of Object.entries(paths)) {
    routes[`GET ${path}`] = async () => {
      await gate;
      return body;
    };
  }
  stubFetch(routes);
  return () => release();
}

function mount(registry: DiscoverRegistry = createDefaultDiscoverRegistry()) {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  return renderWithProviders(
    <FeaturesProvider available={ALL_FEATURES}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        isAdmin={false}
        navigate={vi.fn()}
        initialSavedItems={[]}
        initialQuotas={[]}
        skipFetch
      >
        <DiscoverWithTypeKeys
          active
          isAdmin={false}
          csrfToken="csrf-1"
          userId={1}
          availableFeatures={ALL_FEATURES}
          onNavigate={vi.fn()}
          registry={registry}
        />
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
}

function toolRow(): HTMLElement {
  const row = screen.getByRole('searchbox').closest('form')?.parentElement;
  if (!row) throw new Error('no tool row');
  return row;
}

const keys = (): string[] =>
  within(toolRow())
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? button.textContent ?? '');

const eye = (): HTMLElement =>
  within(toolRow()).getByRole('button', { name: /^(Filters|Genres)/ });

const eyeName = (): string => eye().getAttribute('aria-label') ?? '';

function popover(): HTMLElement {
  return screen.getByRole('dialog', { name: eyeName() });
}

const spinnerShown = (): boolean =>
  within(popover()).queryByRole('status')?.textContent === 'Loading filters…';

const EMPTY = 'Nothing to filter here yet.';

afterEach(async () => {
  cleanup();
  await libraryFormatsStore.flush();
  clearMusicOnboardingCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe('the eye is in place from first paint', () => {
  it.each(['All', 'Movies', 'TV', 'Music', 'Books', 'Audiobooks', 'Comics', 'Podcasts'])(
    'shows a spinner behind it on %s while the data is pending',
    async (type) => {
      vi.stubGlobal('fetch', vi.fn(never));
      const { user } = mount();
      if (type !== 'All') await user.click(typeKey(type));

      await user.click(eye());
      expect(spinnerShown()).toBe(true);
      expect(within(popover()).queryByRole('group')).toBeNull();
    },
  );

  it.each([
    ['Movies', 'Action'],
    ['TV', 'Drama'],
    ['Comics', 'Sci-Fi'],
  ])('fills the same key with %s pills, leaving the tool row as it was', async (type, pill) => {
    const release = gatedFetch();
    const { user } = mount();
    await user.click(typeKey(type));
    const before = keys();
    const key = eye();
    await user.click(key);
    expect(spinnerShown()).toBe(true);

    release();
    expect(await within(popover()).findByRole('button', { name: pill })).toBeTruthy();
    expect(within(popover()).queryByRole('status')).toBeNull();
    expect(eye()).toBe(key);
    expect(keys()).toEqual(before);
  });

  it.each(['Podcasts', 'Music', 'Books', 'Audiobooks'])(
    'says %s has nothing to filter once loaded with no options',
    async (type) => {
      const release = gatedFetch({
        ...PATHS,
        '/api/requests/music/for-me': { configured: false, rows: [], setup: null },
      });
      const { user } = mount();
      await user.click(typeKey(type));
      const before = keys();
      await user.click(eye());

      release();
      expect(await within(popover()).findByText(EMPTY)).toBeTruthy();
      expect(keys()).toEqual(before);
    },
  );

  it('stays, empty, during a typed search', async () => {
    const release = gatedFetch();
    const { user } = mount();
    release();
    await user.click(typeKey('Comics'));
    await screen.findByRole('button', { name: 'Saga' });
    await user.type(screen.getByRole('searchbox'), 'saga');

    await waitFor(async () => {
      await user.click(eye());
      expect(within(popover()).getByText(EMPTY)).toBeTruthy();
    });
  });

  it('is drawn by the host for any registered feed that declares one', async () => {
    const onSelect = vi.fn();
    const registry = createDefaultDiscoverRegistry();
    registry.register({
      id: 'fakeplay',
      order: 200,
      feedType: { id: 'games', label: 'Games' },
      useProvider: () => ({
        load: { start: never, apply: () => undefined },
        configured: true,
        buildRows: () => [],
      }),
      filters: [
        {
          id: 'games',
          label: 'Games',
          icon: Newspaper,
          order: 90,
          render: () => null,
          eye: (ctx) => ({
            loading: !ctx.isSettled('fakeplay'),
            groups: [
              {
                title: 'Platform',
                options: [{ id: 'pc', label: 'PC' }],
                value: 'pc',
                onSelect,
              },
            ],
          }),
        },
      ],
    });
    vi.stubGlobal('fetch', vi.fn(never));
    const { user } = mount(registry);
    await user.click(typeKey('Games'));
    await user.click(eye());
    expect(spinnerShown()).toBe(true);
  });
});

describe('the eye on the other pages', () => {
  it.each([
    ['Services', <ServicesView key="s" isAdmin={false} csrfToken={null} userId={1} />],
    ['Issues', <IssuesView key="i" active userId={1} csrfToken="csrf-1" />],
    [
      'Saved',
      <SavedView key="v" userId={1} csrfToken="csrf-1" availableFeatures={ALL_FEATURES} />,
    ],
  ])('shows a spinner on %s while the data is pending', async (_name, view) => {
    vi.stubGlobal('fetch', vi.fn(never));
    const { user } = renderWithProviders(view);
    const dialog =
      _name === 'Saved'
        ? await user
            .click(screen.getByRole('button', { name: 'Filters' }))
            .then(() => screen.getByRole('dialog', { name: 'Filters' }))
        : await openViewOptions(user);
    expect((await within(dialog).findByRole('status')).textContent).toBe('Loading filters…');
  });

  it('says Services has nothing to filter for a single category', async () => {
    stubFetch({ 'GET /api/services': { services: [] }, 'GET /api/banners': { banners: [] } });
    const { user } = renderWithProviders(
      <ServicesView isAdmin={false} csrfToken={null} userId={1} />,
    );
    const dialog = await openViewOptions(user);
    expect(await within(dialog).findByText(EMPTY)).toBeTruthy();
  });
});
