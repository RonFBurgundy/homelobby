import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type {
  MediaBackendInfo,
  MediaRequestOptions,
  SeerrMediaDetail,
  SeerrSeasonInfo,
} from '@homelobby/shared';
import { FeaturesProvider } from '../../features';
import { ToastProvider } from '../ui';
import { TitleActionsProvider } from '../../actions';
import { fetchMediaRequestOptions } from '../../services/seerrApi';
import {
  SeerrAdvancedOptionsSection,
  SeerrMediaDetailModal,
  SeerrMovieRequestPanel,
  SeerrSeasonPicker,
  buildAdvancedRequestPayload,
  hasAdvancedOptions,
} from '../views/requests';

const SEERR_BACKEND: MediaBackendInfo = {
  id: 'seerr',
  label: 'Seerr',
  capabilities: {
    editSeasons: true,
    request4k: true,
    cancelOwn: true,
    watchlist: true,
  },
  viewer: {
    request4kMovie: true,
    request4kTv: true,
  },
};

const SEERR_NO_4K_BACKEND: MediaBackendInfo = {
  ...SEERR_BACKEND,
  viewer: {
    request4kMovie: false,
    request4kTv: false,
  },
};

const OMBI_BACKEND: MediaBackendInfo = {
  id: 'ombi',
  label: 'Ombi',
  capabilities: {
    editSeasons: false,
    request4k: false,
    cancelOwn: true,
    watchlist: false,
  },
  viewer: {
    request4kMovie: false,
    request4kTv: false,
  },
};

const ANIME_TV_OPTIONS: MediaRequestOptions = {
  servers: [
    { id: 0, name: 'Sonarr', is4k: false, isDefault: true },
    { id: 1, name: 'Sonarr Anime', is4k: false, isDefault: false },
    { id: 2, name: 'Sonarr 4K', is4k: true, isDefault: true },
  ],
  selected: {
    serverId: 0,
    profileId: 2,
    rootFolder: '/anime',
    languageProfileId: 2,
    tags: [2],
  },
  profiles: [
    { id: 1, name: 'HD-1080p' },
    { id: 2, name: 'Anime' },
  ],
  rootFolders: [
    { id: 1, path: '/tv', freeSpace: 500_000_000_000 },
    { id: 2, path: '/anime', freeSpace: 250_000_000_000 },
  ],
  languageProfiles: [
    { id: 1, name: 'English' },
    { id: 2, name: 'Japanese' },
  ],
  tags: [
    { id: 1, label: 'standard' },
    { id: 2, label: 'anime' },
  ],
  isAnime: true,
  canAdvanced: true,
  can4k: true,
  canRequestAsOtherUser: false,
  canBypassQuota: false,
  users: [],
};

const MOVIE_ADVANCED_OPTIONS: MediaRequestOptions = {
  servers: [
    { id: 0, name: 'Radarr', is4k: false, isDefault: true },
    { id: 1, name: 'Radarr 4K', is4k: true, isDefault: true },
    { id: 2, name: 'Radarr Anime', is4k: false, isDefault: false },
  ],
  selected: {
    serverId: 0,
    profileId: 1,
    rootFolder: '/movies',
    languageProfileId: null,
    tags: [1],
  },
  profiles: [
    { id: 1, name: 'HD-1080p' },
    { id: 2, name: 'Remux' },
  ],
  rootFolders: [
    { id: 1, path: '/movies', freeSpace: 1_073_741_824_000 },
    { id: 2, path: '/movies-anime', freeSpace: 536_870_912_000 },
  ],
  languageProfiles: [],
  tags: [
    { id: 1, label: 'movies' },
    { id: 2, label: 'kids' },
  ],
  isAnime: false,
  canAdvanced: true,
  can4k: true,
  canRequestAsOtherUser: false,
  canBypassQuota: false,
  users: [],
};

const BASIC_OPTIONS: MediaRequestOptions = {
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
  can4k: true,
  canRequestAsOtherUser: false,
  canBypassQuota: false,
  users: [],
};

const SEASONS: readonly SeerrSeasonInfo[] = [
  { seasonNumber: 1, name: 'Season 1', episodeCount: 12, airDate: '2023-01-01', status: 'unknown' },
  { seasonNumber: 2, name: 'Season 2', episodeCount: 12, airDate: '2024-01-01', status: 'available' },
];

const MOVIE_DETAIL: SeerrMediaDetail = {
  id: 603,
  mediaType: 'movie',
  mediaDbId: 42,
  title: 'The Matrix',
  tagline: null,
  overview: 'A computer hacker learns about reality.',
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

function renderWithBackend(element: JSX.Element, mediaBackend: MediaBackendInfo): string {
  return renderToStaticMarkup(
    <FeaturesProvider available={new Set(['movies_tv', 'issues'])}>
      <ToastProvider>
        <TitleActionsProvider
          csrfToken="csrf-1"
          userId={1}
          username="alice"
          isAdmin={false}
          navigate={vi.fn()}
          mediaBackend={mediaBackend}
          skipFetch
        >
          {element}
        </TitleActionsProvider>
      </ToastProvider>
    </FeaturesProvider>,
  );
}

describe('Seerr advanced request options UI', () => {
  it('renders SeerrAdvancedOptionsSection only when canAdvanced is true', () => {
    const basicHtml = renderToStaticMarkup(
      <SeerrAdvancedOptionsSection
        mediaType="tv"
        options={BASIC_OPTIONS}
        selected={BASIC_OPTIONS.selected}
        loading={false}
        error={null}
        onSelectServer={vi.fn()}
        onSelectProfile={vi.fn()}
        onSelectRootFolder={vi.fn()}
        onSelectLanguageProfile={vi.fn()}
        onToggleTag={vi.fn()}
      />,
    );
    expect(basicHtml).toBe('');
    expect(hasAdvancedOptions(BASIC_OPTIONS)).toBe(false);
    expect(hasAdvancedOptions(ANIME_TV_OPTIONS)).toBe(true);
  });

  it('displays named servers, profiles, root folders, language profiles, tags, and anime preselection for TV', () => {
    const html = renderToStaticMarkup(
      <SeerrAdvancedOptionsSection
        mediaType="tv"
        options={ANIME_TV_OPTIONS}
        selected={ANIME_TV_OPTIONS.selected}
        loading={false}
        error={null}
        onSelectServer={vi.fn()}
        onSelectProfile={vi.fn()}
        onSelectRootFolder={vi.fn()}
        onSelectLanguageProfile={vi.fn()}
        onToggleTag={vi.fn()}
      />,
    );

    // Server names including Sonarr Anime and Sonarr 4K
    expect(html).toContain('name="seerr-server"');
    expect(html).toContain('Sonarr (Default)');
    expect(html).toContain('Sonarr Anime');
    expect(html).toContain('Sonarr 4K');

    // Anime defaults preselected & marked as (Default)
    expect(html).toContain('name="seerr-profile"');
    expect(html).toContain('value="2" selected=""');
    expect(html).toContain('Anime (Default)');
    expect(html).toContain('name="seerr-root-folder"');
    expect(html).toContain('value="/anime" selected=""');
    expect(html).toContain('/anime (233 GB) (Default)');
    expect(html).toContain('name="seerr-language-profile"');
    expect(html).toContain('Japanese (Default)');
    expect(html).toContain('name="seerr-tag-2"');
    expect(html).toMatch(/name="seerr-tag-2"[^>]*checked=""/);
    expect(html).toContain('* This series is an anime.');
  });

  it('replaces the standalone 4K toggle in SeerrSeasonPicker when advanced server list includes a 4K server, and keeps it for non-advanced 4K users', () => {
    const advancedHtml = renderToStaticMarkup(
      <SeerrSeasonPicker
        seasons={SEASONS}
        selectedSeasons={[1]}
        request4k={false}
        supports4k={true}
        submitting={false}
        quotaLeft={null}
        onToggleSeason={vi.fn()}
        onSelectAllMissing={vi.fn()}
        onClear={vi.fn()}
        onToggle4k={vi.fn()}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        advancedOptions={ANIME_TV_OPTIONS}
        advancedSelected={ANIME_TV_OPTIONS.selected}
        onSelectServer={vi.fn()}
        onSelectProfile={vi.fn()}
        onSelectRootFolder={vi.fn()}
        onSelectLanguageProfile={vi.fn()}
        onToggleTag={vi.fn()}
      />,
    );
    expect(advancedHtml).toContain('data-testid="seerr-advanced-options"');
    expect(advancedHtml).toContain('Sonarr Anime');
    expect(advancedHtml).toContain('Sonarr 4K');
    expect(advancedHtml).not.toContain('name="seerr-request-4k"');

    const nonAdvanced4kHtml = renderToStaticMarkup(
      <SeerrSeasonPicker
        seasons={SEASONS}
        selectedSeasons={[1]}
        request4k={false}
        supports4k={true}
        submitting={false}
        quotaLeft={null}
        onToggleSeason={vi.fn()}
        onSelectAllMissing={vi.fn()}
        onClear={vi.fn()}
        onToggle4k={vi.fn()}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        advancedOptions={BASIC_OPTIONS}
        advancedSelected={BASIC_OPTIONS.selected}
        onSelectServer={vi.fn()}
        onSelectProfile={vi.fn()}
        onSelectRootFolder={vi.fn()}
        onSelectLanguageProfile={vi.fn()}
        onToggleTag={vi.fn()}
      />,
    );
    expect(nonAdvanced4kHtml).not.toContain('data-testid="seerr-advanced-options"');
    expect(nonAdvanced4kHtml).toContain('name="seerr-request-4k"');
  });

  it('shows movie Request caret menu and inline SeerrMovieRequestPanel only for advanced viewers', () => {
    // Advanced movie viewer without 4K still gets Request ▾ caret menu because advanced options exist
    const advNo4kMovieOpts: MediaRequestOptions = {
      ...MOVIE_ADVANCED_OPTIONS,
      servers: [
        { id: 0, name: 'Radarr', is4k: false, isDefault: true },
        { id: 2, name: 'Radarr Anime', is4k: false, isDefault: false },
      ],
      can4k: false,
    };

    const advHtml = renderWithBackend(
      <SeerrMediaDetailModal
        open
        detail={MOVIE_DETAIL}
        loading={false}
        error={null}
        submitting={false}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onSubmitRequest={vi.fn(async () => null)}
        initialRequestOptions={advNo4kMovieOpts}
        initialMovieOptionsOpen
      />,
      SEERR_NO_4K_BACKEND,
    );
    expect(advHtml).toContain('aria-haspopup="menu"');
    expect(advHtml).toContain('data-testid="seerr-movie-request-panel"');
    expect(advHtml).toContain('Radarr (Default)');
    expect(advHtml).toContain('Radarr Anime');
    // Language profile is Sonarr-only and omitted for movies
    expect(advHtml).not.toContain('name="seerr-language-profile"');

    // Basic non-4K viewer sees simple Request button with no caret menu and no options panel
    const basicHtml = renderWithBackend(
      <SeerrMediaDetailModal
        open
        detail={MOVIE_DETAIL}
        loading={false}
        error={null}
        submitting={false}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onSubmitRequest={vi.fn(async () => null)}
        initialRequestOptions={{ ...BASIC_OPTIONS, can4k: false }}
        initialMovieOptionsOpen
      />,
      SEERR_NO_4K_BACKEND,
    );
    expect(basicHtml).not.toContain('aria-haspopup="menu"');
    expect(basicHtml).not.toContain('data-testid="seerr-movie-request-panel"');

    // Selecting a 4K movie server updates SeerrMovieRequestPanel submit button to Request in 4K
    const fourKPanelHtml = renderToStaticMarkup(
      <SeerrMovieRequestPanel
        options={MOVIE_ADVANCED_OPTIONS}
        selected={{ ...MOVIE_ADVANCED_OPTIONS.selected, serverId: 1 }}
        selectedServer={MOVIE_ADVANCED_OPTIONS.servers[1] ?? null}
        loading={false}
        error={null}
        submitting={false}
        quotaLeft={3}
        onSelectServer={vi.fn()}
        onSelectProfile={vi.fn()}
        onSelectRootFolder={vi.fn()}
        onToggleTag={vi.fn()}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(fourKPanelHtml).toContain('Request in 4K · 3 left');
    expect(fourKPanelHtml).toContain('Radarr 4K');

    // Ombi renders no advanced options panel
    const ombiHtml = renderWithBackend(
      <SeerrMediaDetailModal
        open
        detail={MOVIE_DETAIL}
        loading={false}
        error={null}
        submitting={false}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onSubmitRequest={vi.fn(async () => null)}
        initialRequestOptions={{ ...BASIC_OPTIONS, can4k: false }}
        initialMovieOptionsOpen
      />,
      OMBI_BACKEND,
    );
    expect(ombiHtml).not.toContain('data-testid="seerr-movie-request-panel"');
  });

  it('buildAdvancedRequestPayload omits fields for basic users and forwards movie/tv fields accurately', () => {
    expect(buildAdvancedRequestPayload(BASIC_OPTIONS, BASIC_OPTIONS.selected, 'tv')).toEqual({});
    expect(buildAdvancedRequestPayload(ANIME_TV_OPTIONS, ANIME_TV_OPTIONS.selected, 'tv')).toEqual({
      serverId: 0,
      profileId: 2,
      rootFolder: '/anime',
      languageProfileId: 2,
      tags: [2],
    });
    expect(
      buildAdvancedRequestPayload(MOVIE_ADVANCED_OPTIONS, MOVIE_ADVANCED_OPTIONS.selected, 'movie'),
    ).toEqual({
      serverId: 0,
      profileId: 1,
      rootFolder: '/movies',
      tags: [1],
    });
  });

  it('fetchMediaRequestOptions calls /api/requests/media/request-options and parses response', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(ANIME_TV_OPTIONS), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const result = await fetchMediaRequestOptions(
      { mediaType: 'tv', tmdbId: 37854, serverId: 0 },
      fetchMock,
    );
    expect(result).toEqual(ANIME_TV_OPTIONS);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      '/api/requests/media/request-options?mediaType=tv&tmdbId=37854&serverId=0',
    );
  });

  it('shows Request as and Bypass quota only when permitted and reflects target user in confirm labels', () => {
    const users = [
      { id: 42, displayName: 'Alice', homeLobbyUserId: 2, homeLobbyUsername: 'alice' },
      { id: 43, displayName: 'Bob', homeLobbyUserId: null, homeLobbyUsername: null },
    ];
    const adminOptions: MediaRequestOptions = {
      ...BASIC_OPTIONS,
      canRequestAsOtherUser: true,
      canBypassQuota: true,
      users,
    };
    const manageRequestsOptions: MediaRequestOptions = {
      ...BASIC_OPTIONS,
      canRequestAsOtherUser: true,
      canBypassQuota: false,
      users,
    };

    const adminHtml = renderToStaticMarkup(
      <SeerrAdvancedOptionsSection
        mediaType="movie"
        options={adminOptions}
        selected={adminOptions.selected}
        loading={false}
        error={null}
        onBehalfOfSeerrUserId={null}
        ignoreQuota={false}
        onSelectServer={vi.fn()}
        onSelectProfile={vi.fn()}
        onSelectRootFolder={vi.fn()}
        onSelectLanguageProfile={vi.fn()}
        onToggleTag={vi.fn()}
        onSelectOnBehalfOfUser={vi.fn()}
        onToggleIgnoreQuota={vi.fn()}
      />,
    );
    expect(adminHtml).toContain('Request as');
    expect(adminHtml).toContain('Yourself');
    expect(adminHtml).toContain('Alice');
    expect(adminHtml).toContain('Bypass quota');

    const manageHtml = renderToStaticMarkup(
      <SeerrAdvancedOptionsSection
        mediaType="movie"
        options={manageRequestsOptions}
        selected={manageRequestsOptions.selected}
        loading={false}
        error={null}
        onSelectServer={vi.fn()}
        onSelectProfile={vi.fn()}
        onSelectRootFolder={vi.fn()}
        onSelectLanguageProfile={vi.fn()}
        onToggleTag={vi.fn()}
        onSelectOnBehalfOfUser={vi.fn()}
        onToggleIgnoreQuota={vi.fn()}
      />,
    );
    expect(manageHtml).toContain('Request as');
    expect(manageHtml).not.toContain('Bypass quota');

    const basicHtml = renderToStaticMarkup(
      <SeerrAdvancedOptionsSection
        mediaType="movie"
        options={BASIC_OPTIONS}
        selected={BASIC_OPTIONS.selected}
        loading={false}
        error={null}
        onSelectServer={vi.fn()}
        onSelectProfile={vi.fn()}
        onSelectRootFolder={vi.fn()}
        onSelectLanguageProfile={vi.fn()}
        onToggleTag={vi.fn()}
        onSelectOnBehalfOfUser={vi.fn()}
        onToggleIgnoreQuota={vi.fn()}
      />,
    );
    expect(basicHtml).toBe('');

    const pickerHtml = renderToStaticMarkup(
      <SeerrSeasonPicker
        seasons={[
          ...SEASONS,
          {
            seasonNumber: 3,
            name: 'Season 3',
            episodeCount: 10,
            airDate: '2025-01-01',
            status: 'unknown',
          },
        ]}
        selectedSeasons={[1, 3]}
        request4k={false}
        supports4k={false}
        submitting={false}
        quotaLeft={5}
        onToggleSeason={vi.fn()}
        onSelectAllMissing={vi.fn()}
        onClear={vi.fn()}
        onToggle4k={vi.fn()}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
        advancedOptions={adminOptions}
        advancedSelected={adminOptions.selected}
        onSelectServer={vi.fn()}
        onSelectProfile={vi.fn()}
        onSelectRootFolder={vi.fn()}
        onSelectLanguageProfile={vi.fn()}
        onToggleTag={vi.fn()}
        onBehalfOfSeerrUserId={42}
        onBehalfOfName="Alice"
        ignoreQuota={true}
        onSelectOnBehalfOfUser={vi.fn()}
        onToggleIgnoreQuota={vi.fn()}
      />,
    );
    expect(pickerHtml).toContain('Request 2 seasons for Alice');

    const moviePanelHtml = renderToStaticMarkup(
      <SeerrMovieRequestPanel
        options={adminOptions}
        selected={adminOptions.selected}
        selectedServer={null}
        loading={false}
        error={null}
        submitting={false}
        quotaLeft={5}
        onSelectServer={vi.fn()}
        onSelectProfile={vi.fn()}
        onSelectRootFolder={vi.fn()}
        onToggleTag={vi.fn()}
        onBehalfOfSeerrUserId={42}
        onBehalfOfName="Alice"
        ignoreQuota={false}
        onSelectOnBehalfOfUser={vi.fn()}
        onToggleIgnoreQuota={vi.fn()}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(moviePanelHtml).toContain('Request for Alice');

    expect(
      buildAdvancedRequestPayload(BASIC_OPTIONS, BASIC_OPTIONS.selected, 'movie', {
        onBehalfOfSeerrUserId: 42,
        ignoreQuota: true,
      }),
    ).toEqual({});
    expect(
      buildAdvancedRequestPayload(manageRequestsOptions, manageRequestsOptions.selected, 'movie', {
        onBehalfOfSeerrUserId: 42,
        ignoreQuota: true,
      }),
    ).toEqual({ onBehalfOfSeerrUserId: 42 });
    expect(
      buildAdvancedRequestPayload(adminOptions, adminOptions.selected, 'movie', {
        onBehalfOfSeerrUserId: 42,
        ignoreQuota: true,
      }),
    ).toEqual({ onBehalfOfSeerrUserId: 42, ignoreQuota: true });
  });

  it('renders movie options inline directly after tool rows with role=region and tabIndex=-1 heading', () => {
    const html = renderWithBackend(
      <SeerrMediaDetailModal
        open
        detail={MOVIE_DETAIL}
        loading={false}
        error={null}
        submitting={false}
        csrfToken="csrf-1"
        initialRequestOptions={MOVIE_ADVANCED_OPTIONS}
        initialMovieOptionsOpen
        onClose={vi.fn()}
        onSubmitRequest={vi.fn(async () => null)}
      />,
      SEERR_BACKEND,
    );

    const toolRowIdx = html.indexOf('data-action-surface="window"');
    const regionIdx = html.indexOf('role="region"');
    const overviewIdx = html.indexOf(MOVIE_DETAIL.overview);

    expect(toolRowIdx).toBeGreaterThan(-1);
    expect(regionIdx).toBeGreaterThan(toolRowIdx);
    expect(overviewIdx).toBeGreaterThan(regionIdx);

    const regionMatch = /<section id="[^"]+" role="region" aria-labelledby="([^"]+)"/.exec(html);
    expect(regionMatch?.[1]).toBeTruthy();
    expect(html).toContain(`id="${regionMatch?.[1]}" tabindex="-1"`);
    expect(html).toContain('Request options');
  });
});
