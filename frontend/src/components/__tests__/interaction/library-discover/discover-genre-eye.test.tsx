// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TitleActionsProvider } from '../../../../actions';
import { FeaturesProvider } from '../../../../features';
import { DiscoverWithTypeKeys, typeKey } from '../../../../test/discoverKeys';
import { renderWithProviders, stubFetch, type FetchRoutes } from '../../../../test/dom';
import { ALL_FEATURES } from '../../all-features';

const item = (id: number, title: string, mediaType: 'movie' | 'tv') => ({
  id,
  mediaType,
  title,
  overview: '',
  releaseDate: '2020-01-01',
  posterUrl: null,
  voteAverage: null,
  status: 'unknown',
});

const page = (results: unknown[]) => ({
  configured: true,
  feed: 'movies',
  query: '',
  page: 1,
  totalPages: 1,
  results,
});

const routes = (): FetchRoutes => ({
  'GET /api/account/discover-layout': { rows: [] },
  'GET /api/requests/media/home': {
    configured: true,
    rows: [
      { key: 'movies', title: 'Popular movies', feed: 'movies', items: [item(1, 'Alpha', 'movie')] },
      { key: 'tv', title: 'Popular TV', feed: 'tv', items: [item(10, 'Serial', 'tv')] },
    ],
  },
  'GET /api/requests/media/genres/movie': {
    configured: true,
    mediaType: 'movie',
    genres: [
      { id: 28, name: 'Action' },
      { id: 35, name: 'Comedy' },
    ],
  },
  'GET /api/requests/media/genres/tv': {
    configured: true,
    mediaType: 'tv',
    genres: [{ id: 18, name: 'Drama' }],
  },
  'GET /api/requests/media/genre/movie/35?page=1': page([item(2, 'Funny', 'movie')]),
  'GET /api/requests/media/genre/tv/18?page=1': page([item(11, 'Weepy', 'tv')]),
});

function mount() {
  const stub = stubFetch(routes());
  // Feed data outside Movies and TV is not under test: unmatched requests fail quietly.
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const rendered = renderWithProviders(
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
        />
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
  return { ...stub, ...rendered };
}

/** The row holding the search box: the Discover tool row. */
function toolRow(): HTMLElement {
  const row = screen.getByRole('searchbox').closest('form')?.parentElement;
  if (!row) throw new Error('no tool row');
  return row;
}

const eye = (): Promise<HTMLElement> =>
  within(toolRow()).findByRole('button', { name: /^Genres/ });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Movies and TV genre eye', () => {
  it('filters Movies by genre from the tool row and clears with All genres', async () => {
    const { user, calls } = mount();
    await user.click(typeKey('Movies'));
    await screen.findByText('Alpha');

    const key = await eye();
    expect(key.getAttribute('aria-label')).toBe('Genres');
    // No strip in the feed, and only the feed's own Refresh.
    expect(screen.queryByRole('button', { name: 'Comedy' })).toBeNull();
    expect(within(toolRow()).getAllByRole('button', { name: /refresh/i })).toHaveLength(1);

    await user.click(key);
    const popover = screen.getByRole('dialog', { name: 'Genres' });
    expect(
      within(popover).getByRole('button', { name: 'All genres' }).getAttribute('aria-pressed'),
    ).toBe('true');
    await user.click(within(popover).getByRole('button', { name: 'Comedy' }));

    expect(await screen.findByText('Funny')).toBeTruthy();
    const genreCalls = () =>
      calls.filter((c) => c.method === 'GET' && c.path === '/api/requests/media/genre/movie/35');
    expect(genreCalls()).toHaveLength(1);
    expect(key.getAttribute('aria-label')).toBe('Genres (1)');
    expect(key.textContent).toContain('(1)');

    // Picking the current genre again keeps its results.
    await user.click(within(popover).getByRole('button', { name: 'Comedy' }));
    expect(screen.getByText('Funny')).toBeTruthy();

    await user.click(within(popover).getByRole('button', { name: 'All genres' }));
    expect(await screen.findByText('Alpha')).toBeTruthy();
    expect(screen.queryByText('Funny')).toBeNull();
    expect(key.getAttribute('aria-label')).toBe('Genres');
    expect(within(toolRow()).getAllByRole('button', { name: /refresh/i })).toHaveLength(1);
  });

  it('offers TV genres on TV and drops the eye on a feed without filters', async () => {
    const { user, calls } = mount();
    await user.click(typeKey('TV'));
    await screen.findByText('Serial');

    await user.click(await eye());
    const popover = screen.getByRole('dialog', { name: 'Genres' });
    await user.click(await within(popover).findByRole('button', { name: 'Drama' }));
    expect(await screen.findByText('Weepy')).toBeTruthy();
    expect(calls.some((c) => c.path === '/api/requests/media/genre/tv/18')).toBe(true);
    await user.keyboard('{Escape}');

    await user.click(typeKey('All'));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /^Genres/ })).toBeNull(),
    );
  });
});
