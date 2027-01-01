// @vitest-environment happy-dom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  IssueProviderInfo,
  MediaBackendInfo,
  MediaRequestOptions,
  SeerrMediaDetail,
  SeerrMediaItem,
  WatchlistResponse,
} from '@homelobby/shared';
import { TitleActionsProvider } from '../../../actions';
import { FeaturesProvider } from '../../../features';
import { submitSeerrMediaRequest } from '../../../services';
import { renderWithProviders, stubFetch } from '../../../test/dom';
import { SeerrMediaDetailModal } from '../../views/requests/SeerrMediaDetailModal';

const SEERR_BACKEND: MediaBackendInfo = {
  id: 'seerr',
  label: 'Seerr',
  capabilities: { editSeasons: true, request4k: true, cancelOwn: true },
  viewer: { request4kMovie: true, request4kTv: true },
};

const SEERR_ISSUE_PROVIDER: IssueProviderInfo = {
  id: 'seerr',
  label: 'Movies & TV',
  domain: 'media',
  capabilities: { create: true, threads: true, comment: true, setStatus: true, unread: false },
  issueTypes: [
    { id: 'video', label: 'Video' },
    { id: 'audio', label: 'Audio' },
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
};

const BASIC_REQUEST_OPTIONS: MediaRequestOptions = {
  servers: [],
  selected: {
    serverId: null,
    profileId: null,
    rootFolder: null,
    languageProfileId: null,
    tags: [],
  },
  profiles: [],
  rootFolders: [],
  languageProfiles: [],
  tags: [],
  isAnime: false,
  canAdvanced: false,
  can4k: false,
  canRequestAsOtherUser: false,
  canBypassQuota: false,
  users: [],
};

const ACCOUNT_SUMMARY = {
  user: {
    id: 1,
    plexId: null,
    username: 'alice',
    email: null,
    thumb: null,
    role: 'user' as const,
  },
  quotas: [],
  integrations: {},
};

const MOVIE_DETAIL: SeerrMediaDetail = {
  id: 603,
  mediaType: 'movie',
  mediaDbId: 42,
  title: 'The Matrix',
  tagline: 'Welcome to the Real World',
  overview: 'A computer hacker learns about the true nature of reality.',
  posterUrl: null,
  backdropUrl: null,
  releaseDate: '1999-03-31',
  runtime: 136,
  voteAverage: 8.7,
  genres: ['Sci-Fi'],
  status: 'unknown',
  status4k: 'unknown',
  releaseStatus: 'Released',
  seasons: [],
};

const TV_DETAIL: SeerrMediaDetail = {
  id: 95396,
  mediaType: 'tv',
  mediaDbId: 88,
  title: 'Severance',
  tagline: null,
  overview: 'Work-life balance taken literally.',
  posterUrl: null,
  backdropUrl: null,
  releaseDate: '2022-02-18',
  runtime: null,
  voteAverage: 8.4,
  genres: ['Drama'],
  status: 'partially_available',
  status4k: 'unknown',
  releaseStatus: 'Returning Series',
  seasons: [
    { seasonNumber: 0, name: 'Specials', episodeCount: 3, airDate: null, status: 'unknown' },
    { seasonNumber: 1, name: 'Season 1', episodeCount: 9, airDate: '2022-02-18', status: 'available' },
    { seasonNumber: 2, name: 'Season 2', episodeCount: 10, airDate: '2025-01-17', status: 'unknown' },
    { seasonNumber: 3, name: 'Season 3', episodeCount: 8, airDate: null, status: 'unknown' },
  ],
};

function renderMediaModal(detail: SeerrMediaDetail) {
  return renderWithProviders(
    <FeaturesProvider available={new Set(['movies_tv', 'issues'])}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={vi.fn()}
        mediaBackend={SEERR_BACKEND}
        initialIssueProviders={[SEERR_ISSUE_PROVIDER]}
        initialQuotas={[]}
        skipFetch
      >
        <SeerrMediaDetailModal
          open
          detail={detail}
          loading={false}
          error={null}
          submitting={false}
          csrfToken="csrf-1"
          onClose={vi.fn()}
          onSubmitRequest={(input) => submitSeerrMediaRequest(input, 'csrf-1')}
        />
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
}

describe('SeerrMediaDetailModal title-window interactions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('TV Request opens the season picker with nothing ticked; ticking two seasons and confirming POSTs those seasons', async () => {
    const { calls } = stubFetch({
      'GET /api/requests/media/request-options': BASIC_REQUEST_OPTIONS,
      'POST /api/requests/media': { ok: true, requestId: 101, status: 'pending' },
      'GET /api/account/summary': ACCOUNT_SUMMARY,
    });

    const { user } = renderMediaModal(TV_DETAIL);

    await user.click(screen.getByRole('button', { name: 'Request…' }));

    const picker = await screen.findByRole('region', { name: 'Choose seasons' });
    const s2 = within(picker).getByRole('checkbox', { name: /Season 2/ }) as HTMLInputElement;
    const s3 = within(picker).getByRole('checkbox', { name: /Season 3/ }) as HTMLInputElement;
    const confirmBtn = within(picker).getByRole('button', {
      name: /Request 0 seasons/,
    }) as HTMLButtonElement;

    expect(s2.checked).toBe(false);
    expect(s3.checked).toBe(false);
    expect(confirmBtn.disabled).toBe(true);

    await user.click(s2);
    await user.click(s3);

    const enabledConfirm = within(picker).getByRole('button', {
      name: 'Request 2 seasons · 18 episodes',
    }) as HTMLButtonElement;
    expect(enabledConfirm.disabled).toBe(false);

    await user.click(enabledConfirm);

    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST' && c.path === '/api/requests/media')).toBe(true);
    });
    const postCall = calls.find((c) => c.method === 'POST' && c.path === '/api/requests/media')!;
    expect(JSON.parse(String(postCall.init?.body))).toEqual({
      mediaType: 'tv',
      mediaId: 95396,
      seasons: [2, 3],
      is4k: false,
    });
    expect(await screen.findByText('Request submitted.')).toBeTruthy();
  });

  it('movie Request POSTs once and shows success toast; a 409 already_requested shows its message', async () => {
    const { calls } = stubFetch({
      'GET /api/requests/media/request-options': BASIC_REQUEST_OPTIONS,
      'POST /api/requests/media': { ok: true, requestId: 202, status: 'pending' },
      'GET /api/account/summary': ACCOUNT_SUMMARY,
    });

    const { user, unmount } = renderMediaModal(MOVIE_DETAIL);

    await user.click(screen.getByRole('button', { name: 'Request movie' }));

    await waitFor(() => {
      const posts = calls.filter((c) => c.method === 'POST' && c.path === '/api/requests/media');
      expect(posts).toHaveLength(1);
    });
    const firstPost = calls.find((c) => c.method === 'POST' && c.path === '/api/requests/media')!;
    expect(JSON.parse(String(firstPost.init?.body))).toEqual({
      mediaType: 'movie',
      mediaId: 603,
      is4k: false,
    });
    expect(await screen.findByText('Request submitted.')).toBeTruthy();

    unmount();

    // 409 already_requested displays the server conflict message
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const pathname = new URL(url, 'http://localhost').pathname;
      if (pathname === '/api/requests/media/request-options') {
        return new Response(JSON.stringify(BASIC_REQUEST_OPTIONS), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathname === '/api/requests/media') {
        return new Response(
          JSON.stringify({ code: 'already_requested', error: 'This title has already been requested.' }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { user: user409 } = renderMediaModal(MOVIE_DETAIL);
    await user409.click(screen.getByRole('button', { name: 'Request movie' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('This title has already been requested.');
  });

  it('movie Request button transitions to the requested state after submit', async () => {
    stubFetch({
      'GET /api/requests/media/request-options': BASIC_REQUEST_OPTIONS,
      'POST /api/requests/media': { ok: true, requestId: 202, status: 'pending' },
      'GET /api/account/summary': ACCOUNT_SUMMARY,
    });

    const { user } = renderMediaModal(MOVIE_DETAIL);

    await user.click(screen.getByRole('button', { name: 'Request movie' }));
    await screen.findByText('Request submitted.');

    expect(screen.queryByRole('button', { name: 'Request movie' })).toBeNull();
    const requestedBtn = screen.getByRole('button', { name: 'Requested' }) as HTMLButtonElement;
    expect(requestedBtn.disabled).toBe(true);
  });

  it('tracks standard and 4K movie requests separately and resets override when title changes', async () => {
    stubFetch({
      'GET /api/requests/media/request-options': BASIC_REQUEST_OPTIONS,
      'POST /api/requests/media': { ok: true, requestId: 202, status: 'pending', canCancel: true },
      'GET /api/account/summary': ACCOUNT_SUMMARY,
    });

    const { user, rerender } = renderMediaModal(MOVIE_DETAIL);

    await user.click(screen.getByRole('button', { name: 'Request movie' }));
    await screen.findByText('Request submitted.');

    // Standard is now disabled Requested, while 4K remains available in the split menu.
    expect((screen.getByRole('button', { name: 'Requested' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'More request options' }));
    const fourKMenuItem = await screen.findByRole('menuitem', { name: 'Request in 4K' });
    await user.click(fourKMenuItem);
    await screen.findByText('4K request submitted.');

    // Nothing is left to request; the menu only offers to cancel the pending request.
    await user.click(await screen.findByRole('button', { name: 'More request options' }));
    expect(await screen.findByRole('menuitem', { name: 'Cancel request' })).toBeTruthy();
    expect(screen.getAllByRole('menuitem')).toHaveLength(1);
    await user.keyboard('{Escape}');
    expect((screen.getByRole('button', { name: 'Requested' }) as HTMLButtonElement).disabled).toBe(true);

    // Switching to another movie resets the override.
    rerender(
      <FeaturesProvider available={new Set(['movies_tv', 'issues'])}>
        <TitleActionsProvider
          csrfToken="csrf-1"
          userId={1}
          username="alice"
          isAdmin={false}
          navigate={vi.fn()}
          mediaBackend={SEERR_BACKEND}
          initialIssueProviders={[SEERR_ISSUE_PROVIDER]}
          initialQuotas={[]}
          skipFetch
        >
          <SeerrMediaDetailModal
            open
            detail={{ ...MOVIE_DETAIL, id: 604, title: 'The Matrix Reloaded' }}
            loading={false}
            error={null}
            submitting={false}
            csrfToken="csrf-1"
            onClose={vi.fn()}
            onSubmitRequest={(input) => submitSeerrMediaRequest(input, 'csrf-1')}
          />
        </TitleActionsProvider>
      </FeaturesProvider>,
    );

    const freshRequestBtn = screen.getByRole('button', { name: 'Request movie' }) as HTMLButtonElement;
    expect(freshRequestBtn.disabled).toBe(false);
  });

  it('a 409 already_requested also flips the button to requested', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const pathname = new URL(url, 'http://localhost').pathname;
      if (pathname === '/api/requests/media/request-options') {
        return new Response(JSON.stringify(BASIC_REQUEST_OPTIONS), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (pathname === '/api/requests/media') {
        return new Response(
          JSON.stringify({ code: 'already_requested', error: 'This title has already been requested.' }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const { user } = renderMediaModal(MOVIE_DETAIL);
    await user.click(screen.getByRole('button', { name: 'Request movie' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('This title has already been requested.');
    expect(screen.queryByRole('button', { name: 'Request movie' })).toBeNull();
    const requestedBtn = screen.getByRole('button', { name: 'Requested' }) as HTMLButtonElement;
    expect(requestedBtn.disabled).toBe(true);
  });

  it('Report issue in the header opens the report modal for that title', async () => {
    stubFetch({
      'GET /api/requests/media/request-options': BASIC_REQUEST_OPTIONS,
    });

    const { user } = renderMediaModal(MOVIE_DETAIL);

    await user.click(screen.getByRole('button', { name: 'Report issue' }));

    const dialogs = await screen.findAllByRole('dialog');
    const reportDialog = dialogs.find((d) => within(d).queryByText('Report issue') !== null);
    expect(reportDialog).toBeTruthy();
    expect(within(reportDialog!).getByText('The Matrix')).toBeTruthy();
  });

  it('Bookmark/watchlist toggles call add then remove', async () => {
    let savedWatchlist: SeerrMediaItem[] = [];
    const { calls } = stubFetch({
      'GET /api/requests/media/request-options': BASIC_REQUEST_OPTIONS,
      'GET /api/watchlist': (): WatchlistResponse => ({
        provider: { id: 'plex', label: 'Plex', synced: true },
        items: savedWatchlist,
        totalResults: savedWatchlist.length,
        relink: null,
      }),
      'POST /api/watchlist': () => {
        savedWatchlist = [
          {
            id: 603,
            mediaType: 'movie',
            title: 'The Matrix',
            overview: '',
            posterUrl: null,
            releaseDate: '1999-03-31',
            voteAverage: 8.7,
            status: 'unknown',
          },
        ];
        return {};
      },
      'DELETE /api/watchlist/603?mediaType=movie': () => {
        savedWatchlist = [];
        return {};
      },
    });

    const { user } = renderMediaModal(MOVIE_DETAIL);

    await user.click(screen.getByRole('button', { name: 'Add The Matrix to watchlist' }));

    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST' && c.path === '/api/watchlist')).toBe(true);
    });
    const addCall = calls.find((c) => c.method === 'POST' && c.path === '/api/watchlist')!;
    expect(JSON.parse(String(addCall.init?.body))).toEqual({
      tmdbId: 603,
      mediaType: 'movie',
      title: 'The Matrix',
    });

    const removeBtn = await screen.findByRole('button', {
      name: 'Remove The Matrix from watchlist',
    });
    await waitFor(() => expect((removeBtn as HTMLButtonElement).disabled).toBe(false));
    await user.click(removeBtn);

    await waitFor(() => {
      expect(
        calls.some((c) => c.method === 'DELETE' && c.path === '/api/watchlist/603'),
      ).toBe(true);
    });
    expect(
      await screen.findByRole('button', { name: 'Add The Matrix to watchlist' }),
    ).toBeTruthy();
  });

  it('Copy link writes the title URL to the clipboard', async () => {
    stubFetch({
      'GET /api/requests/media/request-options': BASIC_REQUEST_OPTIONS,
    });

    const { user } = renderMediaModal(MOVIE_DETAIL);
    // userEvent.setup() installs its own virtual navigator.clipboard; stub after renderWithProviders.
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    await user.click(screen.getByRole('button', { name: 'Copy link' }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}${window.location.pathname}${window.location.search}#/title/seerr/movie/603`,
    );
    expect(await screen.findByText('Link copied')).toBeTruthy();
  });
});
