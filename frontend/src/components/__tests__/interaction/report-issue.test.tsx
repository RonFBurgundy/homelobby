// @vitest-environment happy-dom
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FEATURE_IDS,
  type ComicBook,
  type ComicSeries,
  type IssueProviderInfo,
  type IssueSummary,
  type PodcastEpisode,
  type PodcastSummary,
  type RecentRequestItem,
} from '@homelobby/shared';
import { renderWithProviders, stubFetch } from '../../../test/dom';
import { ReportIssueModal } from '../../media/ReportIssueModal';
import {
  buildBookReport,
  buildMediaReport,
  buildMusicReport,
} from '../../views/issues/issuesRegistry';
import { searcher as mediaSearcher } from '../../views/issues/searchers/media.searcher';
import {
  RowActions,
  TitleActionsProvider,
  comicBookActionTarget,
  podcastEpisodeActionTarget,
  type TitleActionTarget,
} from '../../../actions';
import { FeaturesProvider } from '../../../features';

const CAPS = {
  create: true,
  threads: true,
  comment: true,
  setStatus: true,
  unread: false,
} as const;

const PROVIDERS: readonly IssueProviderInfo[] = [
  {
    id: 'seerr',
    label: 'Movies & TV',
    domain: 'media',
    capabilities: CAPS,
    issueTypes: [
      { id: 'video', label: 'Video' },
      { id: 'audio', label: 'Audio' },
      { id: 'subtitle', label: 'Subtitle' },
    ],
    detailFields: [
      { key: 'problemSeason', label: 'Season', type: 'season', appliesTo: ['tv'], min: 0 },
      {
        key: 'problemEpisode',
        label: 'Episode',
        type: 'episode',
        appliesTo: ['tv'],
        dependsOn: 'problemSeason',
        min: 0,
      },
    ],
    maxMessageLength: 500,
  },
  {
    id: 'books',
    label: 'Books',
    domain: 'books',
    capabilities: CAPS,
    issueTypes: [
      { id: 'corrupt_file', label: 'Corrupt file' },
      { id: 'wrong_book', label: 'Wrong book' },
    ],
    detailFields: [],
    maxMessageLength: 300,
  },
  {
    id: 'trackseerr',
    label: 'Music',
    domain: 'music',
    capabilities: CAPS,
    issueTypes: [
      { id: 'audio_quality', label: 'Audio quality' },
      { id: 'missing_tracks', label: 'Missing tracks' },
    ],
    detailFields: [],
    maxMessageLength: 300,
  },
];

function makeIssueResponse(provider: string, init: RequestInit | undefined): IssueSummary {
  const body = JSON.parse(String(init?.body ?? '{}')) as {
    target: { kind: string; id: string; title: string };
    issueType: string;
    message: string;
  };
  return {
    provider,
    id: 'iss-101',
    title: body.target.title,
    issueType: body.issueType,
    status: 'open',
    message: body.message,
    reportedBy: 'alice',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    commentCount: 0,
    unread: false,
    target: { kind: body.target.kind, id: body.target.id },
  };
}

describe('ReportIssueModal interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('movie: choose type, type a message, submit POSTs to create-issue endpoint with target and body and shows success toast', async () => {
    const { calls } = stubFetch({
      'POST /api/issues/seerr': (init: RequestInit | undefined) => makeIssueResponse('seerr', init),
    });
    const onSubmitted = vi.fn();

    const { user } = renderWithProviders(
      <ReportIssueModal
        open
        descriptor={buildMediaReport('seerr', 42, 'The Matrix', 'movie')}
        providers={PROVIDERS}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onSubmitted={onSubmitted}
      />,
    );

    await user.selectOptions(screen.getByLabelText('Issue type'), 'audio');
    await user.type(screen.getByLabelText('Issue details'), 'Audio is out of sync.');
    await user.click(screen.getByRole('button', { name: 'Submit issue' }));

    await waitFor(() => {
      expect(calls).toHaveLength(1);
    });
    const call = calls[0]!;
    expect(call.method).toBe('POST');
    expect(call.path).toBe('/api/issues/seerr');
    expect(JSON.parse(String(call.init?.body))).toEqual({
      target: { kind: 'movie', id: '42', title: 'The Matrix' },
      issueType: 'audio',
      message: 'Audio is out of sync.',
    });

    expect(
      await screen.findByText('Issue reported. Thank you for letting us know.'),
    ).toBeTruthy();
    expect(onSubmitted).toHaveBeenCalledTimes(1);
  });

  it('movie: modal stays open showing submitted confirmation and its Close button closes it', async () => {
    stubFetch({
      'POST /api/issues/seerr': (init: RequestInit | undefined) => makeIssueResponse('seerr', init),
    });
    const onClose = vi.fn();

    const { user } = renderWithProviders(
      <ReportIssueModal
        open
        descriptor={buildMediaReport('seerr', 42, 'The Matrix', 'movie')}
        providers={PROVIDERS}
        csrfToken="csrf-1"
        onClose={onClose}
      />,
    );

    await user.selectOptions(screen.getByLabelText('Issue type'), 'audio');
    await user.type(screen.getByLabelText('Issue details'), 'Audio is out of sync.');
    await user.click(screen.getByRole('button', { name: 'Submit issue' }));

    await screen.findByText('Issue reported. Thank you for letting us know.');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Submit issue' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('tv: episode list is empty until season is chosen, lists Specials and Season 2 episode count, and submits Season 2 Episode 5', async () => {
    const { calls } = stubFetch({
      'POST /api/issues/seerr': (init: RequestInit | undefined) => makeIssueResponse('seerr', init),
    });

    const tvDescriptor = buildMediaReport('seerr', 2316, 'The Office', 'tv', [
      { seasonNumber: 0, episodeCount: 3 },
      { seasonNumber: 1, episodeCount: 6 },
      { seasonNumber: 2, episodeCount: 22 },
    ]);

    const { user } = renderWithProviders(
      <ReportIssueModal
        open
        descriptor={tvDescriptor}
        providers={PROVIDERS}
        csrfToken="csrf-1"
        onClose={vi.fn()}
      />,
    );

    const seasonSelect = screen.getByLabelText('Season') as HTMLSelectElement;
    const episodeSelect = screen.getByLabelText('Episode') as HTMLSelectElement;

    expect(Array.from(seasonSelect.options).map((o) => o.textContent)).toEqual([
      'Whole series',
      'Specials',
      'Season 1',
      'Season 2',
    ]);
    expect(episodeSelect.disabled).toBe(true);
    expect(Array.from(episodeSelect.options).map((o) => o.textContent)).toEqual([
      'All episodes',
    ]);

    await user.selectOptions(seasonSelect, '2');

    expect(episodeSelect.disabled).toBe(false);
    const episodeOptionsText = Array.from(episodeSelect.options).map((o) => o.textContent);
    expect(episodeOptionsText).toHaveLength(23);
    expect(episodeOptionsText[0]).toBe('All episodes');
    expect(episodeOptionsText[1]).toBe('Episode 1');
    expect(episodeOptionsText[22]).toBe('Episode 22');

    await user.selectOptions(episodeSelect, '5');
    await user.type(screen.getByLabelText('Issue details'), 'Missing English subtitles');
    await user.click(screen.getByRole('button', { name: 'Submit issue' }));

    await waitFor(() => {
      expect(calls).toHaveLength(1);
    });
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      target: { kind: 'tv', id: '2316', title: 'The Office' },
      issueType: 'video',
      message: 'Missing English subtitles',
      details: { problemSeason: 2, problemEpisode: 5 },
    });
  });

  it('tv: Whole series submits with no season or episode details', async () => {
    const { calls } = stubFetch({
      'POST /api/issues/seerr': (init: RequestInit | undefined) => makeIssueResponse('seerr', init),
    });

    const tvDescriptor = buildMediaReport('seerr', 2316, 'The Office', 'tv', [
      { seasonNumber: 1, episodeCount: 6 },
      { seasonNumber: 2, episodeCount: 22 },
    ]);

    const { user } = renderWithProviders(
      <ReportIssueModal
        open
        descriptor={tvDescriptor}
        providers={PROVIDERS}
        csrfToken="csrf-1"
        onClose={vi.fn()}
      />,
    );

    const seasonSelect = screen.getByLabelText('Season') as HTMLSelectElement;
    const episodeSelect = screen.getByLabelText('Episode') as HTMLSelectElement;

    await user.selectOptions(seasonSelect, '2');
    await user.selectOptions(episodeSelect, '5');
    await user.selectOptions(seasonSelect, '');

    expect(episodeSelect.disabled).toBe(true);
    expect(episodeSelect.value).toBe('');

    await user.type(screen.getByLabelText('Issue details'), 'Wrong aspect ratio across series');
    await user.click(screen.getByRole('button', { name: 'Submit issue' }));

    await waitFor(() => {
      expect(calls).toHaveLength(1);
    });
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      target: { kind: 'tv', id: '2316', title: 'The Office' },
      issueType: 'video',
      message: 'Wrong aspect ratio across series',
    });
  });

  it('book descriptor submits to the books provider', async () => {
    const { calls } = stubFetch({
      'POST /api/issues/books': (init: RequestInit | undefined) => makeIssueResponse('books', init),
    });

    const { user } = renderWithProviders(
      <ReportIssueModal
        open
        descriptor={buildBookReport('book', '7', 'Dune', 'Frank Herbert')}
        providers={PROVIDERS}
        csrfToken="csrf-1"
        onClose={vi.fn()}
      />,
    );

    await user.selectOptions(screen.getByLabelText('Issue type'), 'wrong_book');
    await user.type(screen.getByLabelText('Issue details'), 'File is actually Dune Messiah');
    await user.click(screen.getByRole('button', { name: 'Submit issue' }));

    await waitFor(() => {
      expect(calls).toHaveLength(1);
    });
    expect(calls[0]?.path).toBe('/api/issues/books');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      target: { kind: 'book', id: '7', title: 'Dune', subtitle: 'Frank Herbert' },
      issueType: 'wrong_book',
      message: 'File is actually Dune Messiah',
    });
  });

  it('audiobook descriptor submits to the books provider', async () => {
    const { calls } = stubFetch({
      'POST /api/issues/books': (init: RequestInit | undefined) => makeIssueResponse('books', init),
    });

    const { user } = renderWithProviders(
      <ReportIssueModal
        open
        descriptor={buildBookReport('audiobook', 'ab-1', 'Project Hail Mary', 'Andy Weir')}
        providers={PROVIDERS}
        csrfToken="csrf-1"
        onClose={vi.fn()}
      />,
    );

    await user.type(screen.getByLabelText('Issue details'), 'Chapter 4 ends abruptly');
    await user.click(screen.getByRole('button', { name: 'Submit issue' }));

    await waitFor(() => {
      expect(calls).toHaveLength(1);
    });
    expect(calls[0]?.path).toBe('/api/issues/books');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      target: {
        kind: 'audiobook',
        id: 'ab-1',
        title: 'Project Hail Mary',
        subtitle: 'Andy Weir',
      },
      issueType: 'corrupt_file',
      message: 'Chapter 4 ends abruptly',
    });
  });

  it('music track descriptor submits to the trackseerr provider', async () => {
    const { calls } = stubFetch({
      'POST /api/issues/trackseerr': (init: RequestInit | undefined) => makeIssueResponse('trackseerr', init),
    });

    const { user } = renderWithProviders(
      <ReportIssueModal
        open
        descriptor={buildMusicReport('track', 'trk-9', 'Aerodynamic', 'Daft Punk')}
        providers={PROVIDERS}
        csrfToken="csrf-1"
        onClose={vi.fn()}
      />,
    );

    await user.selectOptions(screen.getByLabelText('Issue type'), 'audio_quality');
    await user.type(screen.getByLabelText('Issue details'), 'Heavy clipping at 1:30');
    await user.click(screen.getByRole('button', { name: 'Submit issue' }));

    await waitFor(() => {
      expect(calls).toHaveLength(1);
    });
    expect(calls[0]?.path).toBe('/api/issues/trackseerr');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      target: { kind: 'track', id: 'trk-9', title: 'Aerodynamic', subtitle: 'Daft Punk' },
      issueType: 'audio_quality',
      message: 'Heavy clipping at 1:30',
    });
  });

  it('textarea maxLength equals the provider message limit and stops input at the limit', async () => {
    stubFetch({});
    const shortProvider: IssueProviderInfo = {
      ...PROVIDERS[0]!,
      maxMessageLength: 20,
    };

    const { user } = renderWithProviders(
      <ReportIssueModal
        open
        descriptor={buildMediaReport('seerr', 42, 'The Matrix', 'movie')}
        providers={[shortProvider]}
        csrfToken="csrf-1"
        onClose={vi.fn()}
      />,
    );

    const textarea = screen.getByLabelText('Issue details') as HTMLTextAreaElement;
    expect(textarea.maxLength).toBe(20);

    await user.type(textarea, 'This message exceeds twenty characters');
    expect(textarea.value).toHaveLength(20);
    expect(textarea.value).toBe('This message exceeds');
  });

  it('server error keeps the modal open and shows the error', async () => {
    const { calls } = stubFetch({});
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push({ method: (init?.method ?? 'GET').toUpperCase(), path: url, url, init });
      return new Response(JSON.stringify({ error: 'Upstream Seerr unavailable' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const onClose = vi.fn();

    const { user } = renderWithProviders(
      <ReportIssueModal
        open
        descriptor={buildMediaReport('seerr', 42, 'The Matrix', 'movie')}
        providers={PROVIDERS}
        csrfToken="csrf-1"
        onClose={onClose}
      />,
    );

    await user.type(screen.getByLabelText('Issue details'), 'Video freezes halfway');
    await user.click(screen.getByRole('button', { name: 'Submit issue' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Upstream Seerr unavailable');
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });
});

const SERIES: ComicSeries = {
  sourceId: 'komga',
  id: 'series-1',
  libraryId: 'lib-1',
  title: 'Saga',
  summary: '',
  publisher: 'Image',
  status: 'ONGOING',
  genres: [],
  authors: ['Brian K. Vaughan'],
  bookCount: 1,
  coverUrl: '/api/comics/komga/series-1/cover',
};

const ISSUE_BOOK: ComicBook = {
  id: 'book-7',
  title: 'Volume One',
  number: '1',
  pageCount: 160,
  sizeBytes: 1000,
  fileType: 'CBZ',
  coverUrl: '/api/comics/komga/series-1/books/book-7/cover',
  downloadUrl: '/api/comics/komga/series-1/books/book-7/download',
};

const SHOW: PodcastSummary = {
  sourceId: 'audiobookshelf',
  id: 'pod-1',
  title: 'Hardcore History',
  author: 'Dan Carlin',
  description: '',
  episodeCount: 1,
  genres: [],
  coverUrl: '/api/podcasts/audiobookshelf/pod-1/cover',
};

const EPISODE: PodcastEpisode = {
  id: 'ep-9',
  title: 'Twilight of the Aesir',
  description: '',
  publishedAt: '2026-02-15T12:00:00.000Z',
  durationSeconds: 60,
  sizeBytes: 1000,
  season: null,
  episode: '68',
  downloadUrl: '/api/podcasts/audiobookshelf/pod-1/episodes/ep-9/download',
};

function renderRowTools(target: TitleActionTarget) {
  return renderWithProviders(
    <FeaturesProvider
      available={new Set([FEATURE_IDS.comics, FEATURE_IDS.podcasts, FEATURE_IDS.issues])}
    >
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        isAdmin={false}
        navigate={vi.fn()}
        initialQuotas={[]}
        initialIssueProviders={PROVIDERS}
        skipFetch
      >
        <RowActions target={target} csrfToken="csrf-1" />
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
}

describe('row-tool reports use the parent id', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    {
      name: 'comic issue reports against its series',
      target: comicBookActionTarget(ISSUE_BOOK, SERIES),
      expected: {
        kind: 'comic',
        id: 'komga:series-1',
        title: 'Saga · Volume One',
        subtitle: 'Brian K. Vaughan',
        posterUrl: SERIES.coverUrl,
      },
    },
    {
      name: 'podcast episode reports against its show',
      target: podcastEpisodeActionTarget(EPISODE, SHOW),
      expected: {
        kind: 'podcast',
        id: 'audiobookshelf:pod-1',
        title: 'Hardcore History · Twilight of the Aesir',
        subtitle: 'Dan Carlin',
        posterUrl: SHOW.coverUrl,
      },
    },
  ])('$name', async ({ target, expected }) => {
    const { calls } = stubFetch({
      'POST /api/issues/books': (init: RequestInit | undefined) => makeIssueResponse('books', init),
    });
    const { user } = renderRowTools(target);

    await user.click(screen.getByRole('button', { name: 'Report issue' }));
    await user.selectOptions(screen.getByLabelText('Issue type'), 'corrupt_file');
    await user.type(screen.getByLabelText('Issue details'), 'Broken file.');
    await user.click(screen.getByRole('button', { name: 'Submit issue' }));

    await waitFor(() => {
      expect(calls).toHaveLength(1);
    });
    expect(calls[0]!.path).toBe('/api/issues/books');
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      target: expected,
      issueType: 'corrupt_file',
      message: 'Broken file.',
    });
  });

  it('offers no Report on a comic issue or episode whose parent is unknown', () => {
    renderRowTools(comicBookActionTarget(ISSUE_BOOK));
    renderRowTools(podcastEpisodeActionTarget(EPISODE));
    expect(screen.queryByRole('button', { name: 'Report issue' })).toBeNull();
  });

  it('a grouped music request shows Report disabled with the reason', () => {
    const grouped: RecentRequestItem = {
      id: 'music:group-1',
      sourceId: 'trackseerr',
      domain: 'music',
      mediaType: 'track',
      externalId: null,
      title: 'Road trip',
      subtitle: null,
      imageUrl: null,
      status: 'available',
      requestedBy: null,
      requestedByViewer: true,
      canCancel: false,
      cancelRemovesRecordOnly: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      group: { id: 'pl-1', kind: 'playlist', label: 'Road trip', count: 3, availableCount: 3 },
      book: null,
    };
    renderRowTools({
      integration: 'trackseerr',
      kind: 'request',
      id: grouped.id,
      title: grouped.title,
      subtitle: null,
      payload: grouped,
    });
    const report = screen.getByRole('button', { name: 'Report issue' }) as HTMLButtonElement;
    expect(report.disabled).toBe(true);
    expect(report.title).toBe('Report an issue on a single track or album from this group');
  });
});

describe('Issues search for Movies & TV', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function descriptorFor(provider: 'seerr' | 'ombi', mediaDbId: number | null) {
    const item = {
      id: 550,
      mediaType: 'movie',
      title: 'Fight Club',
      overview: '',
      releaseDate: '1999-10-15',
      posterUrl: null,
      voteAverage: null,
      status: 'available',
    };
    stubFetch({
      'GET /api/requests/media': {
        configured: true,
        feed: 'trending',
        query: 'fight',
        page: 1,
        totalPages: 1,
        results: [item],
      },
      'GET /api/requests/media/detail/movie/550': {
        ...item,
        tagline: null,
        runtime: null,
        backdropUrl: null,
        genres: [],
        status4k: 'unknown',
        releaseStatus: null,
        seasons: [],
        mediaDbId,
      },
    });
    const hits = await mediaSearcher.search('fight', {
      providers: PROVIDERS.filter((p) => p.domain !== 'media').concat({ ...PROVIDERS[0]!, id: provider }),
      signal: new AbortController().signal,
    });
    return hits[0]!.toDescriptor();
  }

  it.each(['seerr', 'ombi'] as const)('%s reports by TMDB id', async (provider) => {
    expect((await descriptorFor(provider, 12))?.target.id).toBe('550');
  });

  it('seerr cannot report a title Seerr has no media record for', async () => {
    expect(await descriptorFor('seerr', null)).toBeNull();
  });
});
