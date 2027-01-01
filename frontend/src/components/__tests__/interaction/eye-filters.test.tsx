// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FEATURE_IDS, type ComicLibrary } from '@homelobby/shared';
import { TitleActionsProvider } from '../../../actions';
import { FeaturesProvider } from '../../../features';
import { renderWithProviders, stubFetch, type FetchRoutes } from '../../../test/dom';
import { openViewOptions } from '../../../test/viewOptions';
import { clearOnboardingCardsCache } from '../../../onboarding/useOnboardingCards';
import { ComicsView } from '../../views/ComicsView';
import { IssuesView } from '../../views/IssuesView';
import { MusicLibraryView } from '../../views/MusicLibraryView';
import { MyRequestsView } from '../../views/MyRequestsView';
import { PodcastsView } from '../../views/PodcastsView';
import { TrackseerrRequestsPanel } from '../../views/requests/TrackseerrRequestsPanel';

const FEATURES: ReadonlySet<string> = new Set<string>([
  FEATURE_IDS.moviesTv,
  FEATURE_IDS.music,
  FEATURE_IDS.issues,
  FEATURE_IDS.comics,
  FEATURE_IDS.podcasts,
]);

function mount(node: JSX.Element, routes: FetchRoutes) {
  const stub = stubFetch(routes);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const view = renderWithProviders(
    <FeaturesProvider available={FEATURES}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin
        navigate={vi.fn()}
        initialSavedItems={[]}
        initialQuotas={[]}
        skipFetch
      >
        {node}
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
  return { ...view, calls: stub.calls };
}

/** Opens the eye, picks a pill and checks it reads as pressed. */
async function choose(
  user: ReturnType<typeof mount>['user'],
  group: string,
  name: string,
): Promise<void> {
  const popover = await openViewOptions(user);
  const pills = within(popover).getByRole('group', { name: group });
  await user.click(within(pills).getByRole('button', { name }));
  expect(within(pills).getByRole('button', { name }).getAttribute('aria-pressed')).toBe('true');
  await user.keyboard('{Escape}');
}

const eye = (): HTMLElement => screen.getByRole('button', { name: /^View options/ });

function expectNoTabRow(): void {
  expect(screen.queryByRole('tablist')).toBeNull();
}

beforeEach(() => {
  clearOnboardingCardsCache();
});

afterEach(() => {
  cleanup();
  clearOnboardingCardsCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('every page keeps its filters in the eye', () => {
  it('Music library: a mode pill refetches and counts as a filter', async () => {
    const page = { configured: true, items: [], hasMore: false };
    const { user, calls } = mount(<MusicLibraryView />, {
      'GET /api/music-library/albums': page,
      'GET /api/music-library/artists': page,
    });
    expectNoTabRow();
    expect(eye().getAttribute('aria-label')).toBe('View options');

    await choose(user, 'Music library view', 'Artists A-Z');

    await waitFor(() =>
      expect(calls.some((c) => c.url === '/api/music-library/artists?limit=24')).toBe(true),
    );
    expect(eye().getAttribute('aria-label')).toBe('View options (1)');
    expect(eye().textContent).toContain('(1)');
  });

  it('Comics: Show and Library pills change the view and the request', async () => {
    const libraries: readonly ComicLibrary[] = [
      { sourceId: 'komga', id: 'a', name: 'Main' },
      { sourceId: 'komga', id: 'b', name: 'Manga' },
    ];
    const page = { configured: true, items: [], hasMore: false, libraries };
    const { user, calls } = mount(<ComicsView userId={1} csrfToken="csrf-1" />, {
      'GET /api/comics': page,
      'GET /api/saved': { items: [] },
    });
    await waitFor(() => expect(calls.some((c) => c.path === '/api/comics')).toBe(true));
    expectNoTabRow();
    expect(screen.queryByRole('group', { name: 'Comics view' })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();

    await choose(user, 'Comics view', 'Saved (0)');
    expect(screen.getByText('Nothing saved yet.')).toBeTruthy();
    expect(eye().getAttribute('aria-label')).toBe('View options (1)');

    await choose(user, 'Library', 'Manga');
    await waitFor(() =>
      expect(calls.some((c) => c.url === '/api/comics?limit=24&library=komga%3Ab')).toBe(true),
    );
    expect(screen.queryByText('Nothing saved yet.')).toBeNull();
    expect(eye().getAttribute('aria-label')).toBe('View options (1)');
  });

  it('Podcasts: the Show pill switches the view with no row of its own', async () => {
    const { user } = mount(<PodcastsView userId={1} csrfToken="csrf-1" />, {
      'GET /api/podcasts': { configured: true, items: [], hasMore: false },
      'GET /api/saved': { items: [] },
    });
    expectNoTabRow();
    expect(screen.queryByRole('group', { name: 'Podcasts view' })).toBeNull();

    await choose(user, 'Podcasts view', 'Saved (0)');

    expect(screen.getByText('Nothing saved yet.')).toBeTruthy();
    expect(eye().getAttribute('aria-label')).toBe('View options (1)');
  });

  it('Music playlists: the page tabs are the exception and stay out of the eye', async () => {
    const { user, calls } = mount(
      <TrackseerrRequestsPanel active csrfToken="csrf-1" userId={1} />,
      {
        'GET /api/requests/music/playlists': {
          configured: true,
          playlists: [],
          trackseerrUrl: 'https://trackseerr.example/',
        },
        'GET /api/requests/music/plex-playlists': { configured: true, playlists: [] },
        'GET /api/requests/music/mixes': { configured: true, mixes: [], maxMixes: 10 },
      },
    );
    const link = await screen.findByRole('link', { name: 'Open in TrackSeerr' });
    expect(link.getAttribute('href')).toBe('https://trackseerr.example/');
    expect(screen.getByRole('button', { name: 'Add playlist' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Refresh/ })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /^View options/ })).toHaveLength(1);

    await user.click(screen.getByRole('tab', { name: 'Mixes' }));

    await waitFor(() =>
      expect(calls.some((c) => c.path === '/api/requests/music/mixes')).toBe(true),
    );
    expect(screen.queryByRole('button', { name: 'Add playlist' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add mix' })).toBeTruthy();
  });

  it('Issues: a domain pill narrows the list, one row with Report an issue', async () => {
    const provider = (id: string, label: string, domain: string) => ({
      id,
      label,
      domain,
      capabilities: { create: true, threads: false, comment: false, setStatus: false, unread: false },
      issueTypes: [{ id: 'video', label: 'Video' }],
      detailFields: [],
      maxMessageLength: 300,
    });
    const item = (from: string, title: string) => ({
      provider: from,
      id: title,
      title,
      issueType: 'video',
      status: 'open',
      message: 'Broken',
      reportedBy: 'sam',
      createdAt: '2026-01-02T00:00:00Z',
      updatedAt: null,
      commentCount: 0,
      unread: false,
      target: null,
    });
    const { user } = mount(<IssuesView active csrfToken="csrf-1" userId={1} isAdmin />, {
      'GET /api/issues': {
        providers: [
          provider('seerr', 'Movies & TV', 'media'),
          provider('trackseerr', 'Music', 'music'),
        ],
        items: [item('seerr', 'The Matrix'), item('trackseerr', 'Discovery')],
      },
    });
    await screen.findByText('The Matrix');
    expect(screen.getByRole('button', { name: 'Report an issue' })).toBeTruthy();
    expectNoTabRow();

    await choose(user, 'Filter issues by domain', 'Music');

    expect(screen.queryByText('The Matrix')).toBeNull();
    expect(screen.getByText('Discovery')).toBeTruthy();
    expect(eye().getAttribute('aria-label')).toBe('View options (1)');
  });

  it('My requests: domain and owner pills are both filters in the eye', async () => {
    const empty = { configured: true, scope: 'all', requests: [], hasMore: false };
    const { user, calls } = mount(
      <MyRequestsView
        active
        csrfToken="csrf-1"
        userId={1}
        isAdmin
        availableFeatures={FEATURES}
      />,
      {
        'GET /api/requests/media/requests': { ...empty, totalResults: 0, seerrUrl: null },
        'GET /api/requests/music/requests': { ...empty, total: 0, trackseerrUrl: null },
      },
    );
    await screen.findByText('No requests found');
    expectNoTabRow();
    expect(eye().getAttribute('aria-label')).toBe('View options');

    await choose(user, 'Filter requests by owner', 'Mine');
    await waitFor(() => expect(calls.some((c) => c.url.includes('scope=mine'))).toBe(true));
    expect(eye().getAttribute('aria-label')).toBe('View options (1)');

    await choose(user, 'Filter requests by domain', 'Music');
    expect(eye().getAttribute('aria-label')).toBe('View options (2)');
  });
});
