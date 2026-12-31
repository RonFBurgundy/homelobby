// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MediaBackendInfo, SeerrMediaDetail, SeerrMediaItem } from '@homelobby/shared';
import { TitleActionsProvider } from '../../../actions';
import { FeaturesProvider } from '../../../features';
import { renderWithProviders, stubFetch } from '../../../test/dom';
import { WatchlistView } from '../../views/WatchlistView';
import { ALL_FEATURES } from '../all-features';

const MOVIE: SeerrMediaItem = {
  id: 101,
  mediaType: 'movie',
  title: 'Arrival',
  overview: '',
  releaseDate: '2016-11-11',
  posterUrl: null,
  voteAverage: 7.9,
  status: 'unknown',
};

const DETAIL: SeerrMediaDetail = {
  id: 101,
  mediaType: 'movie',
  mediaDbId: null,
  title: 'Arrival',
  tagline: '',
  overview: '',
  posterUrl: null,
  backdropUrl: null,
  releaseDate: '2016-11-11',
  runtime: 116,
  voteAverage: 7.9,
  genres: [],
  status: 'unknown',
  status4k: 'unknown',
  releaseStatus: 'Released',
  seasons: [],
};

const BACKEND: MediaBackendInfo = {
  id: 'seerr',
  label: 'Seerr',
  capabilities: { editSeasons: true, request4k: false, cancelOwn: true },
  viewer: { request4kMovie: false, request4kTv: false },
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Watchlist page cards follow the title window', () => {
  it('shows Requested after a request, and reverts after a cancel, without Refresh', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { calls } = stubFetch({
      'GET /api/watchlist': {
        provider: { id: 'plex', label: 'Plex', synced: true },
        items: [MOVIE],
        totalResults: 1,
        relink: null,
      },
      'GET /api/requests/media/detail/movie/101': DETAIL,
      'GET /api/requests/media/request-options': {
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
      },
      'POST /api/requests/media': { ok: true, requestId: 7, status: 'pending', canCancel: true },
      'DELETE /api/requests/item/seerr/seerr%3A7': { ok: true },
    });
    const { user } = renderWithProviders(
      <FeaturesProvider available={ALL_FEATURES}>
        <TitleActionsProvider
          csrfToken="csrf-1"
          userId={1}
          isAdmin={false}
          navigate={vi.fn()}
          mediaBackend={BACKEND}
          initialSavedItems={[]}
          initialQuotas={[]}
          skipFetch
        >
          <WatchlistView mediaType="movie" csrfToken="csrf-1" />
        </TitleActionsProvider>
      </FeaturesProvider>,
    );
    const card = await screen.findByRole('button', { name: /Arrival/ });
    const requested = (): HTMLElement | null =>
      within(card.closest('div') as HTMLElement).queryByRole('img', { name: 'Requested' });
    expect(requested()).toBeNull();
    const fetches = () => calls.filter((c) => c.path === '/api/watchlist').length;

    await user.click(card);
    await user.click(await screen.findByRole('button', { name: 'Request movie' }));
    await screen.findByText('Request submitted.');
    await waitFor(() => expect(requested()).toBeTruthy());
    expect(
      calls.filter((c) => c.method === 'POST' && c.path === '/api/requests/media'),
    ).toHaveLength(1);
    const beforeCancel = fetches();

    await user.click(screen.getByRole('button', { name: 'More request options' }));
    const cancel = within(await screen.findByRole('menu')).getByRole('menuitem', {
      name: 'Cancel request',
    });
    await user.click(cancel);
    await user.click(screen.getByRole('menuitem', { name: /Are you sure/ }));
    await screen.findByText('Request cancelled.');

    await waitFor(() => expect(requested()).toBeNull());
    expect(fetches()).toBeGreaterThan(beforeCancel);
  });
});
