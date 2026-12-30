// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  MediaBackendInfo,
  MediaRequestOptions,
  MediaRequestSelectedOptions,
  SeerrCollection,
  SeerrMediaDetail,
  SeerrRequestRecord,
  SeerrSeasonInfo,
} from '@homelobby/shared';
import { TitleActionsProvider } from '../../../../actions';
import { FeaturesProvider } from '../../../../features';
import { submitSeerrMediaRequest } from '../../../../services';
import { errorResponse, renderWithProviders, stubFetch } from '../../../../test/dom';
import { SeerrAdvancedOptionsSection } from '../../../views/requests/SeerrAdvancedOptionsSection';
import { SeerrMediaDetailModal } from '../../../views/requests/SeerrMediaDetailModal';
import { SeerrMovieRequestPanel } from '../../../views/requests/SeerrMovieRequestPanel';
import {
  SeerrCollectionRail,
  SeerrCollectionSection,
} from '../../../views/requests/SeerrPersonCollection';
import {
  SeerrSeasonEditor,
  SeerrSeasonEditorView,
} from '../../../views/requests/SeerrSeasonEditor';
import { SeerrSeasonPicker } from '../../../views/requests/SeerrSeasonPicker';

function getHeaders(init: RequestInit | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = init?.headers;
  if (!raw) return out;
  if (raw instanceof Headers) {
    raw.forEach((v, k) => {
      out[k.toLowerCase()] = v;
    });
  } else if (Array.isArray(raw)) {
    for (const [k, v] of raw) out[k.toLowerCase()] = v;
  } else {
    for (const [k, v] of Object.entries(raw)) {
      if (v !== undefined) out[k.toLowerCase()] = String(v);
    }
  }
  return out;
}

const SEASONS: SeerrSeasonInfo[] = [
  { seasonNumber: 0, name: 'Specials', episodeCount: 2, airDate: null, status: 'unknown' },
  { seasonNumber: 1, name: 'Season 1', episodeCount: 8, airDate: '2022-01-01', status: 'available' },
  { seasonNumber: 2, name: 'Season 2', episodeCount: 10, airDate: '2023-01-01', status: 'unknown' },
  {
    seasonNumber: 3,
    name: 'Season 3',
    episodeCount: 1,
    airDate: '2024-01-01',
    status: 'partially_available',
  },
  { seasonNumber: 4, name: 'Season 4', episodeCount: 6, airDate: null, status: 'pending' },
  { seasonNumber: 5, name: 'Season 5', episodeCount: 5, airDate: null, status: 'processing' },
];

const ADV_OPTIONS: MediaRequestOptions = {
  servers: [
    {
      id: 0,
      name: 'Radarr HD',
      is4k: false,
      isDefault: true,
    },
    {
      id: 1,
      name: 'Radarr 4K',
      is4k: true,
      isDefault: false,
    },
  ],
  selected: {
    serverId: 0,
    profileId: 1,
    rootFolder: '/movies',
    languageProfileId: 1,
    tags: [],
  },
  profiles: [
    { id: 10, name: 'HD-1080p' },
    { id: 2, name: 'HD-720p' },
    { id: 1, name: 'Any' },
  ],
  rootFolders: [
    { id: 1, path: '/movies', freeSpace: 53687091200 },
    { id: 2, path: '/movies-4k', freeSpace: 1099511627776 },
  ],
  languageProfiles: [
    { id: 1, name: 'English' },
    { id: 2, name: 'Japanese' },
  ],
  tags: [
    { id: 7, label: 'hdr' },
    { id: 8, label: 'anime' },
  ],
  isAnime: true,
  canAdvanced: true,
  can4k: true,
  canRequestAsOtherUser: true,
  canBypassQuota: true,
  users: [
    { id: 42, displayName: 'Bob', homeLobbyUserId: null, homeLobbyUsername: null },
    { id: 43, displayName: 'Carol', homeLobbyUserId: null, homeLobbyUsername: null },
  ],
};

const ADV_SELECTED: MediaRequestSelectedOptions = {
  serverId: 0,
  profileId: 1,
  rootFolder: '/movies',
  languageProfileId: 1,
  tags: [],
};

const SEERR_BACKEND: MediaBackendInfo = {
  id: 'seerr',
  label: 'Seerr',
  capabilities: { editSeasons: true, request4k: true, cancelOwn: true },
  viewer: { request4kMovie: true, request4kTv: true },
};

const MOVIE_DETAIL: SeerrMediaDetail = {
  id: 603,
  mediaType: 'movie',
  mediaDbId: 42,
  title: 'The Matrix',
  tagline: null,
  overview: 'A computer hacker learns the truth.',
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

const TV_RECORD: SeerrRequestRecord = {
  id: 12,
  mediaType: 'tv',
  mediaId: 1396,
  title: 'Breaking Bad',
  posterUrl: null,
  releaseDate: '2008-01-20',
  status: 'pending',
  mediaStatus: 'unknown',
  is4k: false,
  seasons: [2],
  requestedBy: 'alice',
  canCancel: false,
  cancelRemovesRecordOnly: false,
  createdAt: '2026-03-02T00:00:00Z',
};

const COLLECTION: SeerrCollection = {
  id: 10,
  name: 'The Matrix Collection',
  overview: '',
  posterUrl: null,
  backdropUrl: null,
  parts: [
    {
      id: 603,
      mediaType: 'movie',
      title: 'The Matrix',
      overview: '',
      releaseDate: '1999-03-31',
      posterUrl: null,
      voteAverage: 8.7,
      status: 'available',
    },
    {
      id: 604,
      mediaType: 'movie',
      title: 'The Matrix Reloaded',
      overview: '',
      releaseDate: '2003-05-15',
      posterUrl: null,
      voteAverage: 7.2,
      status: 'unknown',
    },
  ],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('SeerrAdvancedOptionsSection', () => {
  it('renders loading and error states before options arrive, and hides when no advanced options exist', () => {
    const callbacks = {
      onSelectServer: vi.fn(),
      onSelectProfile: vi.fn(),
      onSelectRootFolder: vi.fn(),
      onSelectLanguageProfile: vi.fn(),
      onToggleTag: vi.fn(),
    };

    const { rerender } = renderWithProviders(
      <SeerrAdvancedOptionsSection
        mediaType="movie"
        options={null}
        selected={ADV_SELECTED}
        loading
        error={null}
        {...callbacks}
      />,
    );
    expect(screen.getByText('Loading request options…')).toBeTruthy();

    rerender(
      <SeerrAdvancedOptionsSection
        mediaType="movie"
        options={null}
        selected={ADV_SELECTED}
        loading={false}
        error="Failed to load options"
        {...callbacks}
      />,
    );
    expect(screen.getByRole('alert').textContent).toBe('Failed to load options');

    rerender(
      <SeerrAdvancedOptionsSection
        mediaType="movie"
        options={{
          ...ADV_OPTIONS,
          servers: [ADV_OPTIONS.servers[0]!],
          profiles: [ADV_OPTIONS.profiles[0]!],
          rootFolders: [ADV_OPTIONS.rootFolders[0]!],
          languageProfiles: [ADV_OPTIONS.languageProfiles[0]!],
          tags: [],
          canAdvanced: false,
          canRequestAsOtherUser: false,
          canBypassQuota: false,
        }}
        selected={ADV_SELECTED}
        loading={false}
        error={null}
        {...callbacks}
      />,
    );
    expect(screen.queryByTestId('seerr-advanced-options')).toBeNull();
  });

  it('triggers server, profile, root folder, language profile, tag, request-as, and bypass-quota changes', async () => {
    const onSelectServer = vi.fn();
    const onSelectProfile = vi.fn();
    const onSelectRootFolder = vi.fn();
    const onSelectLanguageProfile = vi.fn();
    const onToggleTag = vi.fn();
    const onSelectOnBehalfOfUser = vi.fn();
    const onToggleIgnoreQuota = vi.fn();

    const { user } = renderWithProviders(
      <SeerrAdvancedOptionsSection
        mediaType="tv"
        options={ADV_OPTIONS}
        selected={{ ...ADV_SELECTED, tags: [7] }}
        loading={false}
        error="Partial warning"
        onBehalfOfSeerrUserId={42}
        ignoreQuota={false}
        onSelectServer={onSelectServer}
        onSelectProfile={onSelectProfile}
        onSelectRootFolder={onSelectRootFolder}
        onSelectLanguageProfile={onSelectLanguageProfile}
        onToggleTag={onToggleTag}
        onSelectOnBehalfOfUser={onSelectOnBehalfOfUser}
        onToggleIgnoreQuota={onToggleIgnoreQuota}
      />,
    );

    expect(screen.getByRole('alert').textContent).toBe('Partial warning');
    expect(screen.getByText('* This series is an anime.')).toBeTruthy();

    // Profiles are sorted numeric/base: Any, HD-720p, HD-1080p
    const profileSelect = screen.getByLabelText('Quality Profile') as HTMLSelectElement;
    expect(Array.from(profileSelect.options).map((o) => o.textContent)).toEqual([
      'Any (Default)',
      'HD-720p',
      'HD-1080p',
    ]);

    await user.selectOptions(screen.getByLabelText('Destination Server'), '1');
    expect(onSelectServer).toHaveBeenCalledWith(1);

    await user.selectOptions(profileSelect, '10');
    expect(onSelectProfile).toHaveBeenCalledWith(10);

    await user.selectOptions(screen.getByLabelText('Root Folder'), '/movies-4k');
    expect(onSelectRootFolder).toHaveBeenCalledWith('/movies-4k');

    await user.selectOptions(screen.getByLabelText('Language Profile'), '2');
    expect(onSelectLanguageProfile).toHaveBeenCalledWith(2);

    await user.click(screen.getByRole('checkbox', { name: 'anime' }));
    expect(onToggleTag).toHaveBeenCalledWith(8);

    await user.selectOptions(screen.getByLabelText('Request as'), '43');
    expect(onSelectOnBehalfOfUser).toHaveBeenCalledWith(43);

    await user.selectOptions(screen.getByLabelText('Request as'), '');
    expect(onSelectOnBehalfOfUser).toHaveBeenCalledWith(null);

    await user.click(screen.getByRole('checkbox', { name: 'Bypass quota' }));
    expect(onToggleIgnoreQuota).toHaveBeenCalledWith(true);
  });
});

describe('SeerrMovieRequestPanel', () => {
  it('renders 4K/on-behalf labels, disables submit when server missing or loading, and invokes submit/cancel', async () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();

    const { user, rerender } = renderWithProviders(
      <SeerrMovieRequestPanel
        options={ADV_OPTIONS}
        selected={{ ...ADV_SELECTED, serverId: null }}
        selectedServer={ADV_OPTIONS.servers[1]!}
        loading={false}
        error={null}
        submitting={false}
        quotaLeft={5}
        onBehalfOfSeerrUserId={42}
        onBehalfOfName="Bob"
        onSelectServer={vi.fn()}
        onSelectProfile={vi.fn()}
        onSelectRootFolder={vi.fn()}
        onToggleTag={vi.fn()}
        onSelectOnBehalfOfUser={vi.fn()}
        onToggleIgnoreQuota={vi.fn()}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />,
    );

    const submitDisabled = screen.getByRole('button', {
      name: 'Request in 4K for Bob',
    }) as HTMLButtonElement;
    expect(submitDisabled.disabled).toBe(true);

    rerender(
      <SeerrMovieRequestPanel
        options={ADV_OPTIONS}
        selected={{ ...ADV_SELECTED, serverId: 1 }}
        selectedServer={ADV_OPTIONS.servers[1]!}
        loading={false}
        error={null}
        submitting={false}
        quotaLeft={5}
        onBehalfOfSeerrUserId={null}
        onBehalfOfName={null}
        ignoreQuota={false}
        onSelectServer={vi.fn()}
        onSelectProfile={vi.fn()}
        onSelectRootFolder={vi.fn()}
        onToggleTag={vi.fn()}
        onSelectOnBehalfOfUser={vi.fn()}
        onToggleIgnoreQuota={vi.fn()}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />,
    );

    const submitEnabled = screen.getByRole('button', {
      name: 'Request in 4K · 5 left',
    }) as HTMLButtonElement;
    expect(submitEnabled.disabled).toBe(false);
    await user.click(submitEnabled);
    expect(onSubmit).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);

    rerender(
      <SeerrMovieRequestPanel
        options={ADV_OPTIONS}
        selected={{ ...ADV_SELECTED, serverId: 1 }}
        selectedServer={ADV_OPTIONS.servers[1]!}
        loading={false}
        error={null}
        submitting
        quotaLeft={5}
        onSelectServer={vi.fn()}
        onSelectProfile={vi.fn()}
        onSelectRootFolder={vi.fn()}
        onToggleTag={vi.fn()}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />,
    );
    const busyBtn = screen.getByRole('button', { name: 'Requesting…' }) as HTMLButtonElement;
    expect(busyBtn.disabled).toBe(true);
    expect(busyBtn.getAttribute('aria-busy')).toBe('true');
  });

  it('submits advanced movie options (4K server, profile, root folder, tag, request-as, bypass quota) with X-CSRF-Token', async () => {
    const fourKOptions: MediaRequestOptions = {
      ...ADV_OPTIONS,
      selected: { serverId: 1, profileId: 2, rootFolder: '/movies-4k', languageProfileId: null, tags: [7] },
      profiles: [
        { id: 2, name: 'Ultra-HD' },
        { id: 10, name: 'Remux-2160p' },
      ],
      rootFolders: [
        { id: 1, path: '/movies', freeSpace: 500 },
        { id: 2, path: '/movies-4k', freeSpace: 1000 },
      ],
    };

    const { calls } = stubFetch({
      'GET /api/requests/media/request-options': ADV_OPTIONS,
      'GET /api/requests/media/request-options?mediaType=movie&tmdbId=603': ADV_OPTIONS,
      'GET /api/requests/media/request-options?mediaType=movie&tmdbId=603&serverId=1': fourKOptions,
      'POST /api/requests/media': { ok: true, requestId: 301, status: 'pending' },
      'GET /api/account/summary': {
        user: { id: 1, plexId: null, username: 'alice', email: null, thumb: null, role: 'admin' },
        quotas: [],
        integrations: {},
      },
    });

    const { user } = renderWithProviders(
      <FeaturesProvider available={new Set(['movies_tv'])}>
        <TitleActionsProvider
          csrfToken="csrf-movie-1"
          userId={1}
          username="alice"
          isAdmin
          navigate={vi.fn()}
          mediaBackend={SEERR_BACKEND}
          initialIssueProviders={[]}
          initialQuotas={[]}
          skipFetch
        >
          <SeerrMediaDetailModal
            open
            detail={MOVIE_DETAIL}
            loading={false}
            error={null}
            submitting={false}
            csrfToken="csrf-movie-1"
            initialMovieOptionsOpen
            onClose={vi.fn()}
            onSubmitRequest={(input) => submitSeerrMediaRequest(input, 'csrf-movie-1')}
          />
        </TitleActionsProvider>
      </FeaturesProvider>,
    );

    const panel = await screen.findByTestId('seerr-movie-request-panel');
    await user.selectOptions(within(panel).getByLabelText('Destination Server'), '1');
    await waitFor(() =>
      expect(within(panel).getByRole('button', { name: 'Request in 4K' })).toBeTruthy(),
    );

    // The server's own options arrive after the label changes and would overwrite the picks below.
    const confirm = within(panel).getByRole('button', { name: 'Request in 4K' }) as HTMLButtonElement;
    await waitFor(() => expect(confirm.disabled).toBe(false));
    await user.selectOptions(within(panel).getByLabelText('Quality Profile'), '10');
    await user.selectOptions(within(panel).getByLabelText('Root Folder'), '/movies');
    await user.click(within(panel).getByRole('checkbox', { name: 'anime' }));
    await user.selectOptions(within(panel).getByLabelText('Request as'), '42');
    await user.click(within(panel).getByRole('checkbox', { name: 'Bypass quota' }));

    await user.click(within(panel).getByRole('button', { name: 'Request in 4K for Bob' }));

    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.path === '/api/requests/media')).toBe(true),
    );
    const post = calls.find((c) => c.method === 'POST' && c.path === '/api/requests/media')!;
    expect(getHeaders(post.init)['x-csrf-token']).toBe('csrf-movie-1');
    expect(JSON.parse(String(post.init?.body))).toEqual({
      mediaType: 'movie',
      mediaId: 603,
      is4k: true,
      serverId: 1,
      profileId: 10,
      rootFolder: '/movies',
      tags: [7, 8],
      onBehalfOfSeerrUserId: 42,
      ignoreQuota: true,
    });
  });
});

describe('SeerrSeasonPicker', () => {
  it('starts with nothing ticked, counts seasons and episodes in confirm label, and triggers all controls', async () => {
    const onToggleSeason = vi.fn();
    const onSelectAllMissing = vi.fn();
    const onClear = vi.fn();
    const onToggle4k = vi.fn();
    const onSubmit = vi.fn();
    const onCancel = vi.fn();

    const { user, rerender } = renderWithProviders(
      <SeerrSeasonPicker
        seasons={SEASONS}
        selectedSeasons={[]}
        request4k={false}
        supports4k
        submitting={false}
        quotaLeft={4}
        onToggleSeason={onToggleSeason}
        onSelectAllMissing={onSelectAllMissing}
        onClear={onClear}
        onToggle4k={onToggle4k}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />,
    );

    // Nothing pre-ticked
    for (const cb of screen.getAllByRole('checkbox') as HTMLInputElement[]) {
      expect(cb.checked).toBe(false);
    }
    // Specials, Season 1 (available), Season 4 (pending), Season 5 (processing) are disabled
    expect((screen.getByRole('checkbox', { name: /Specials/ }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('checkbox', { name: /Season 1/ }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('checkbox', { name: /Season 2/ }) as HTMLInputElement).disabled).toBe(false);
    expect((screen.getByRole('checkbox', { name: /Season 3/ }) as HTMLInputElement).disabled).toBe(false);
    expect((screen.getByRole('checkbox', { name: /Season 4/ }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('checkbox', { name: /Season 5/ }) as HTMLInputElement).disabled).toBe(true);

    const emptySubmit = screen.getByRole('button', {
      name: 'Request 0 seasons · 0 episodes · 4 left',
    }) as HTMLButtonElement;
    expect(emptySubmit.disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Clear' }) as HTMLButtonElement).disabled).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Select all missing' }));
    expect(onSelectAllMissing).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('checkbox', { name: /Season 2/ }));
    expect(onToggleSeason).toHaveBeenCalledWith(2);

    await user.click(screen.getByRole('checkbox', { name: '4K' }));
    expect(onToggle4k).toHaveBeenCalledWith(true);

    // Rerender with 4K enabled and seasons 2 & 3 selected (10 + 1 = 11 episodes)
    rerender(
      <SeerrSeasonPicker
        seasons={SEASONS}
        selectedSeasons={[2, 3]}
        request4k
        supports4k
        submitting={false}
        quotaLeft={4}
        onToggleSeason={onToggleSeason}
        onSelectAllMissing={onSelectAllMissing}
        onClear={onClear}
        onToggle4k={onToggle4k}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />,
    );

    // In 4K mode, Season 1 (standard available) becomes selectable while Specials remains disabled
    expect((screen.getByRole('checkbox', { name: /Specials/ }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('checkbox', { name: /Season 1/ }) as HTMLInputElement).disabled).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onClear).toHaveBeenCalledTimes(1);

    const activeSubmit = screen.getByRole('button', {
      name: 'Request 2 seasons · 11 episodes · 4 left',
    }) as HTMLButtonElement;
    expect(activeSubmit.disabled).toBe(false);
    await user.click(activeSubmit);
    expect(onSubmit).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('hides standalone 4K toggle when advanced 4K server controls 4K and forwards advanced callbacks', async () => {
    const onSelectServer = vi.fn();
    const onSelectLanguageProfile = vi.fn();
    const { user } = renderWithProviders(
      <SeerrSeasonPicker
        seasons={SEASONS}
        selectedSeasons={[3]}
        request4k={false}
        supports4k
        submitting={false}
        quotaLeft={null}
        onToggleSeason={vi.fn()}
        onSelectAllMissing={vi.fn()}
        onClear={vi.fn()}
        onToggle4k={vi.fn()}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        advancedOptions={ADV_OPTIONS}
        advancedSelected={ADV_SELECTED}
        onBehalfOfName="Bob"
        onSelectServer={onSelectServer}
        onSelectProfile={vi.fn()}
        onSelectRootFolder={vi.fn()}
        onSelectLanguageProfile={onSelectLanguageProfile}
        onToggleTag={vi.fn()}
      />,
    );

    expect(screen.queryByRole('checkbox', { name: '4K' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Request 1 season for Bob · 1 episode' })).toBeTruthy();

    await user.selectOptions(screen.getByLabelText('Destination Server'), '1');
    expect(onSelectServer).toHaveBeenCalledWith(1);

    await user.selectOptions(screen.getByLabelText('Language Profile'), '2');
    expect(onSelectLanguageProfile).toHaveBeenCalledWith(2);
  });
});

describe('SeerrSeasonEditor', () => {
  it('loads seasons, saves updated seasons with X-CSRF-Token, and handles errors/cancel', async () => {
    const onSaved = vi.fn();
    const onClose = vi.fn();
    const { calls } = stubFetch({
      'GET /api/requests/media/detail/tv/1396': {
        id: 1396,
        mediaType: 'tv',
        title: 'Breaking Bad',
        tagline: null,
        overview: '',
        releaseDate: null,
        runtime: null,
        voteAverage: null,
        posterUrl: null,
        backdropUrl: null,
        genres: [],
        status: 'pending',
        status4k: 'unknown',
        releaseStatus: null,
        seasons: [
          { seasonNumber: 0, name: 'Specials', episodeCount: 2, airDate: null, status: 'unknown' },
          { seasonNumber: 1, name: 'Season 1', episodeCount: 7, airDate: null, status: 'available' },
          { seasonNumber: 2, name: 'Season 2', episodeCount: 13, airDate: null, status: 'unknown' },
          { seasonNumber: 3, name: 'Season 3', episodeCount: 13, airDate: null, status: 'unknown' },
        ],
      },
      'PUT /api/requests/media/requests/12/seasons': { ...TV_RECORD, seasons: [2, 3] },
    });

    const { user } = renderWithProviders(
      <SeerrSeasonEditor
        requestId={12}
        mediaId={1396}
        current={[2]}
        csrfToken="csrf-season-1"
        onSaved={onSaved}
        onClose={onClose}
      />,
    );

    expect(screen.getByLabelText('Loading seasons')).toBeTruthy();
    await screen.findByLabelText(/Season 3/);

    expect(screen.queryByLabelText(/Season 0/)).toBeNull();
    expect((screen.getByLabelText(/Season 1/) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText(/Season 2/) as HTMLInputElement).checked).toBe(true);
    const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    await user.click(screen.getByLabelText(/Season 3/));
    expect(saveBtn.disabled).toBe(false);
    await user.click(saveBtn);

    expect(await screen.findByText('Seasons updated.')).toBeTruthy();
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.path).toBe('/api/requests/media/requests/12/seasons');
    expect(getHeaders(put.init)['x-csrf-token']).toBe('csrf-season-1');
    expect(JSON.parse(String(put.init?.body))).toEqual({ seasons: [2, 3] });
    expect(onSaved).toHaveBeenCalledWith({ ...TV_RECORD, seasons: [2, 3] });

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows error toast when save fails or csrfToken is missing, and alert when load fails', async () => {
    stubFetch({
      'GET /api/requests/media/detail/tv/1396': {
        id: 1396,
        mediaType: 'tv',
        title: 'Breaking Bad',
        tagline: null,
        overview: '',
        releaseDate: null,
        runtime: null,
        voteAverage: null,
        posterUrl: null,
        backdropUrl: null,
        genres: [],
        status: 'pending',
        status4k: 'unknown',
        releaseStatus: null,
        seasons: [
          { seasonNumber: 1, name: 'Season 1', episodeCount: 7, airDate: null, status: 'unknown' },
          { seasonNumber: 2, name: 'Season 2', episodeCount: 13, airDate: null, status: 'unknown' },
        ],
      },
      'PUT /api/requests/media/requests/12/seasons': errorResponse(500, 'Seerr rejected update'),
    });

    const { user, unmount } = renderWithProviders(
      <SeerrSeasonEditor
        requestId={12}
        mediaId={1396}
        current={[1]}
        csrfToken="csrf-1"
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    await user.click(await screen.findByLabelText(/Season 2/));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Seerr rejected update')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false);
    unmount();

    // Missing CSRF token
    const { calls } = stubFetch({
      'GET /api/requests/media/detail/tv/1396': {
        id: 1396,
        mediaType: 'tv',
        title: 'Breaking Bad',
        tagline: null,
        overview: '',
        releaseDate: null,
        runtime: null,
        voteAverage: null,
        posterUrl: null,
        backdropUrl: null,
        genres: [],
        status: 'pending',
        status4k: 'unknown',
        releaseStatus: null,
        seasons: [
          { seasonNumber: 1, name: 'Season 1', episodeCount: 7, airDate: null, status: 'unknown' },
          { seasonNumber: 2, name: 'Season 2', episodeCount: 13, airDate: null, status: 'unknown' },
        ],
      },
    });
    const { user: noCsrfUser, unmount: unmount2 } = renderWithProviders(
      <SeerrSeasonEditor
        requestId={12}
        mediaId={1396}
        current={[1]}
        csrfToken={null}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await noCsrfUser.click(await screen.findByLabelText(/Season 2/));
    await noCsrfUser.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Session token missing. Please reload the page.')).toBeTruthy();
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
    unmount2();

    // Load error & SeerrSeasonEditorView inline error
    stubFetch({
      'GET /api/requests/media/detail/tv/1396': errorResponse(502, 'Detail unavailable'),
    });
    renderWithProviders(
      <SeerrSeasonEditor
        requestId={12}
        mediaId={1396}
        current={[1]}
        csrfToken="csrf-1"
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect((await screen.findByRole('alert')).textContent).toBe('Detail unavailable');

    renderWithProviders(
      <SeerrSeasonEditorView
        seasons={[SEASONS[2]!]}
        current={[2]}
        selected={[2]}
        saving={false}
        error="Only pending requests can be edited"
        onToggle={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText('Only pending requests can be edited')).toBeTruthy();
  });
});

describe('SeerrPersonCollection', () => {
  it('loads a collection, hides the current title, and opens another part on click', async () => {
    const onSelectTitle = vi.fn();
    stubFetch({
      'GET /api/requests/media/collection/10': COLLECTION,
    });

    const { user } = renderWithProviders(
      <SeerrCollectionSection
        collectionId={10}
        collectionName="The Matrix Collection"
        currentId={603}
        onSelectTitle={onSelectTitle}
      />,
    );

    expect(screen.getByText('Loading The Matrix Collection…')).toBeTruthy();
    expect(await screen.findByText('Part of The Matrix Collection')).toBeTruthy();
    expect(screen.queryByText('The Matrix')).toBeNull();

    await user.click(screen.getByRole('button', { name: /The Matrix Reloaded/ }));
    expect(onSelectTitle).toHaveBeenCalledWith(COLLECTION.parts[1]);
  });

  it('shows an error alert when the collection fails to load and hides empty rails', async () => {
    stubFetch({
      'GET /api/requests/media/collection/10': errorResponse(502, 'Collection unavailable'),
    });

    renderWithProviders(
      <SeerrCollectionSection
        collectionId={10}
        collectionName="The Matrix Collection"
        currentId={603}
        onSelectTitle={vi.fn()}
      />,
    );
    expect((await screen.findByRole('alert')).textContent).toBe('Collection unavailable');

    renderWithProviders(
      <SeerrCollectionRail
        collection={{ ...COLLECTION, parts: [COLLECTION.parts[0]!] }}
        currentId={603}
        onSelectTitle={vi.fn()}
      />,
    );
    expect(screen.queryByText('Part of The Matrix Collection')).toBeNull();
  });
});
