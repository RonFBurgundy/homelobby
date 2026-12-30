// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FEATURE_IDS,
  type AudiobookCollection,
  type AudiobookItem,
  type CollectionGapsResponse,
  type LibraryGenre,
  type LibraryGenreItem,
  type SavedItem,
} from '@homelobby/shared';
import { TitleActionsProvider } from '../../../../actions';
import { FeaturesProvider } from '../../../../features';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { AudiobooksView } from '../../../views/AudiobooksView';

const FEATURES = new Set<string>([
  FEATURE_IDS.books,
  FEATURE_IDS.audiobooks,
  FEATURE_IDS.issues,
]);

const AB_NEWEST: AudiobookItem = {
  id: 'ab-1',
  libraryId: 'lib-1',
  title: 'Project Hail Mary',
  subtitle: null,
  authors: ['Andy Weir'],
  narrators: ['Ray Porter'],
  seriesName: 'Hail Mary #1',
  genres: ['Sci-Fi'],
  publishedYear: '2021',
  description: 'Space rescue.',
  durationSeconds: 3600,
  numChapters: 12,
  coverUrl: '/api/audiobooks/ab-1/cover',
  addedAt: '2026-01-10T00:00:00.000Z',
  downloadUrl: '/api/audiobooks/ab-1/download',
  hasEbook: false,
};

const AB_BY_TITLE: AudiobookItem = {
  id: 'ab-2',
  libraryId: 'lib-1',
  title: 'A Fire Upon the Deep',
  subtitle: null,
  authors: ['Vernor Vinge'],
  narrators: ['Peter Larkin'],
  seriesName: null,
  genres: ['Sci-Fi'],
  publishedYear: '1992',
  description: 'Zones of Thought.',
  durationSeconds: 4200,
  numChapters: 20,
  coverUrl: '/api/audiobooks/ab-2/cover',
  addedAt: '2026-01-08T00:00:00.000Z',
  downloadUrl: '/api/audiobooks/ab-2/download',
  hasEbook: true,
};

const AB_BY_AUTHOR: AudiobookItem = {
  id: 'ab-3',
  libraryId: 'lib-1',
  title: 'The Martian',
  subtitle: null,
  authors: ['Andy Weir'],
  narrators: ['R.C. Bray'],
  seriesName: null,
  genres: ['Sci-Fi'],
  publishedYear: '2014',
  description: 'Mars survival.',
  durationSeconds: 3800,
  numChapters: 18,
  coverUrl: '/api/audiobooks/ab-3/cover',
  addedAt: '2026-01-02T00:00:00.000Z',
  downloadUrl: '/api/audiobooks/ab-3/download',
  hasEbook: false,
};

const COLLECTIONS: readonly AudiobookCollection[] = [
  {
    id: 'col-1',
    kind: 'collection',
    name: 'Hugo Winners',
    description: 'Award-winning sci-fi',
    itemCount: 1,
    items: [AB_BY_TITLE],
  },
];

const SERIES: readonly AudiobookCollection[] = [
  {
    id: 'ser-1',
    kind: 'series',
    name: 'Hail Mary',
    description: null,
    itemCount: 1,
    items: [AB_NEWEST],
  },
];

const SAVED_AUDIOBOOK: SavedItem = {
  kind: 'audiobook',
  itemId: 'ab-1',
  title: 'Project Hail Mary',
  authors: ['Andy Weir'],
  coverUrl: '/api/audiobooks/ab-1/cover',
  savedAt: '2026-01-11T00:00:00.000Z',
};

const GENRES: readonly LibraryGenre[] = [
  { name: 'Sci-Fi', itemCount: 2, format: 'audiobook' },
];

const GENRE_ITEMS: readonly LibraryGenreItem[] = [
  {
    externalId: 'ab-1',
    title: 'Project Hail Mary',
    authors: ['Andy Weir'],
    coverUrl: '/api/audiobooks/ab-1/cover',
    format: 'audiobook',
  },
];

const GAPS_RESPONSE: CollectionGapsResponse = {
  pending: 0,
  generatedAt: '2026-01-01T00:00:00.000Z',
  sources: [{ id: 'audiobookshelf', label: 'Audiobookshelf', state: 'ready', reason: null }],
  series: [],
};

function renderAudiobooks(initialSavedItems: readonly SavedItem[] = []) {
  return renderWithProviders(
    <FeaturesProvider available={FEATURES}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={vi.fn()}
        initialSavedItems={initialSavedItems}
        initialQuotas={[]}
        skipFetch
      >
        <AudiobooksView
          availableFeatures={FEATURES}
          userId={1}
          csrfToken="csrf-1"
          isAdmin={false}
        />
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
}

function baseRoutes(savedItems: readonly SavedItem[] = [SAVED_AUDIOBOOK]) {
  return {
    'GET /api/audiobooks?sort=newest': {
      configured: true,
      items: [AB_NEWEST],
      total: 1,
    },
    'GET /api/audiobooks?sort=title': {
      configured: true,
      items: [AB_BY_TITLE],
      total: 1,
    },
    'GET /api/audiobooks?sort=author': {
      configured: true,
      items: [AB_BY_AUTHOR, AB_NEWEST],
      total: 2,
    },
    'GET /api/audiobooks?q=weir&sort=author': {
      configured: true,
      items: [AB_BY_AUTHOR],
      total: 1,
    },
    'GET /api/audiobooks?q=zzznomatch&sort=author': {
      configured: true,
      items: [],
      total: 0,
    },
    'GET /api/audiobooks?q=Andy+Weir&limit=24': {
      configured: true,
      items: [AB_NEWEST, AB_BY_AUTHOR],
      total: 2,
    },
    'GET /api/audiobooks/collections': {
      configured: true,
      collections: COLLECTIONS,
      series: SERIES,
    },
    'GET /api/saved': { items: savedItems },
    'GET /api/onboarding/cards?placement=audiobooks': { cards: [] },
    'POST /api/library/formats': { results: {}, itemResults: [] },
  };
}

describe('AudiobooksView interactions', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('switches sort options (Newest, Title, Author) and filters with the search box', async () => {
    const { calls } = stubFetch(baseRoutes());
    const { user } = renderAudiobooks([SAVED_AUDIOBOOK]);

    expect(await screen.findByRole('button', { name: 'Project Hail Mary' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Title' }));
    expect(await screen.findByRole('button', { name: 'A Fire Upon the Deep' })).toBeTruthy();
    expect(calls.some((c) => c.method === 'GET' && c.url === '/api/audiobooks?sort=title')).toBe(
      true,
    );

    await user.click(screen.getByRole('button', { name: 'Author' }));
    expect(await screen.findByRole('button', { name: 'The Martian' })).toBeTruthy();
    expect(calls.some((c) => c.method === 'GET' && c.url === '/api/audiobooks?sort=author')).toBe(
      true,
    );

    const searchInput = screen.getByRole('searchbox', { name: 'Search audiobooks' });
    await user.type(searchInput, 'zzznomatch');
    expect(await screen.findByText('No matching audiobooks found')).toBeTruthy();

    await user.clear(searchInput);
    await user.type(searchInput, 'weir');
    expect(await screen.findByRole('button', { name: 'The Martian' })).toBeTruthy();
    expect(
      calls.some((c) => c.method === 'GET' && c.url === '/api/audiobooks?q=weir&sort=author'),
    ).toBe(true);
  });

  it('opens a collection from the filter dropdown, opens an audiobook window, and returns', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/audiobooks?q=Vernor+Vinge&limit=24': {
        configured: true,
        items: [AB_BY_TITLE],
        total: 1,
      },
    });
    const { user } = renderAudiobooks([SAVED_AUDIOBOOK]);

    await screen.findByRole('button', { name: 'Project Hail Mary' });

    await user.click(screen.getByRole('button', { name: 'Filter by collection or series' }));
    const dropdown = await screen.findByRole('region', { name: 'Collections and series filter' });
    const filterInput = within(dropdown).getByRole('searchbox', {
      name: 'Filter collections and series',
    });
    await user.type(filterInput, 'Hugo');
    expect(within(dropdown).queryByRole('button', { name: /Hail Mary/ })).toBeNull();

    await user.click(within(dropdown).getByRole('button', { name: 'Hugo Winners (1)' }));
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Collection: Hugo Winners' }),
    ).toBeTruthy();
    expect(screen.getByText('Award-winning sci-fi')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'A Fire Upon the Deep' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByRole('heading', { level: 3, name: 'A Fire Upon the Deep' }),
    ).toBeTruthy();
    expect(
      within(dialog).getAllByRole('link', { name: 'Download A Fire Upon the Deep' }).length,
    ).toBeGreaterThan(0);

    await user.click(within(dialog).getByRole('button', { name: 'Close audiobook details' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    await user.click(screen.getByRole('button', { name: 'Back to All Audiobooks' }));
    expect(
      screen.queryByRole('heading', { level: 2, name: 'Collection: Hugo Winners' }),
    ).toBeNull();
  });

  it('opens Saved tab, opens a saved audiobook window, and switches Genres and Missing tabs', async () => {
    const { calls } = stubFetch({
      ...baseRoutes(),
      'GET /api/library/items/audiobookshelf/ab-1': {
        format: 'audiobook',
        sourceId: 'audiobookshelf',
        item: AB_NEWEST,
      },
      'GET /api/library/genres': { genres: GENRES },
      'GET /api/library/genres/Sci-Fi': { genre: 'Sci-Fi', items: GENRE_ITEMS },
      'GET /api/library/series-gaps': GAPS_RESPONSE,
    });

    const { user } = renderAudiobooks([SAVED_AUDIOBOOK]);
    await screen.findByRole('button', { name: 'Project Hail Mary' });

    const savedTab = await screen.findByRole('button', { name: 'Saved (1)' });
    await user.click(savedTab);

    const savedCard = await screen.findByRole('button', { name: 'Project Hail Mary' });
    await user.click(savedCard);

    await waitFor(() => {
      expect(
        calls.some(
          (c) => c.method === 'GET' && c.path === '/api/library/items/audiobookshelf/ab-1',
        ),
      ).toBe(true);
    });
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByRole('heading', { level: 3, name: 'Project Hail Mary' }),
    ).toBeTruthy();

    await user.click(within(dialog).getByRole('button', { name: 'Close audiobook details' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    await user.click(screen.getByRole('button', { name: 'Genres' }));
    const genreBtn = await screen.findByRole('button', { name: 'Browse Sci-Fi (2)' });
    await user.click(genreBtn);
    expect(await screen.findByRole('heading', { level: 2, name: 'Sci-Fi' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back to Genres' }));

    await user.click(screen.getByRole('button', { name: 'Missing' }));
    expect(
      await screen.findByText('No missing volumes. Every series you have is complete.'),
    ).toBeTruthy();
  });

  it('shows an error alert when loading audiobooks fails', async () => {
    stubFetch({
      ...baseRoutes(),
      'GET /api/audiobooks?sort=newest': errorResponse(502, 'Audiobookshelf unreachable'),
    });

    renderAudiobooks();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Audiobookshelf unreachable');
  });
});
