// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FEATURE_IDS } from '@homelobby/shared';
import { TitleActionsProvider } from '../../../../actions';
import { FeaturesProvider } from '../../../../features';
import { libraryFormatsStore } from '../../../../hooks/useLibraryFormats';
import { renderWithProviders, stubFetch } from '../../../../test/dom';
import { EntityLogoCard } from '../../../media/EntityLogoCard';
import { SeeMoreCard } from '../../../media/SeeMoreCard';
import { DiscoverView } from '../../../views/DiscoverView';

describe('EntityLogoCard and SeeMoreCard', () => {
  afterEach(async () => {
    cleanup();
    window.location.hash = '';
    await libraryFormatsStore.flush();
    vi.unstubAllGlobals();
  });

  it('EntityLogoCard renders logo, falls back to name on image error, and triggers onOpen', async () => {
    const onOpen = vi.fn();
    const { user, rerender } = renderWithProviders(
      <EntityLogoCard name="HBO" logoUrl="/logos/hbo.png" onOpen={onOpen} />,
    );

    const img = document.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('/logos/hbo.png');

    await user.click(screen.getByRole('button', { name: 'HBO' }));
    expect(onOpen).toHaveBeenCalledTimes(1);

    // Image load error falls back to text label
    fireEvent.error(img!);
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText('HBO')).toBeTruthy();

    // Null logoUrl renders text label directly
    rerender(<EntityLogoCard name="A24" logoUrl={null} onOpen={onOpen} />);
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText('A24')).toBeTruthy();
  });

  it('SeeMoreCard renders poster and square variants with/without subtitle and triggers onClick', async () => {
    const onClick = vi.fn();
    const { user, rerender } = renderWithProviders(
      <SeeMoreCard
        variant="poster"
        label="Browse movies"
        subtitle="Filter & genres"
        onClick={onClick}
      />,
    );

    const posterBtn = screen.getByRole('button', { name: 'Browse movies — Filter & genres' });
    await user.click(posterBtn);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(<SeeMoreCard variant="square" label="See all" onClick={onClick} />);
    const squareBtn = screen.getByRole('button', { name: 'See all' });
    await user.click(squareBtn);
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('clicking a network/studio EntityLogoCard in DiscoverView opens its collection page', async () => {
    stubFetch({
      'GET /api/banners': { banners: [] },
      'GET /api/taste/sources': { sources: [] },
      'GET /api/account/discover-layout': { rows: [] },
      'GET /api/stats/footer': { stats: [] },
      'GET /api/requests/recent': { items: [] },
      'GET /api/watchlist': {
        provider: { id: 'plex', label: 'Plex', synced: false },
        items: [],
        totalResults: 0,
        relink: null,
      },
      'GET /api/discover/recommendations': { configured: false, items: [], seeds: [] },
      'GET /api/requests/media/home': { configured: false, rows: [] },
      'GET /api/requests/media/networks': {
        configured: true,
        networks: [{ id: 49, name: 'HBO', logoUrl: null }],
      },
      'GET /api/requests/media/studios': {
        configured: true,
        studios: [{ id: 41077, name: 'A24', logoUrl: null }],
      },
      'GET /api/requests/music/for-me': { configured: false, rows: [], setup: null },
      'GET /api/account/music/favorite-artists': { artists: [], genres: [], onboardingDone: true },
      'GET /api/books?feed=new': { configured: false, feed: 'new', query: '', books: [], hasMore: false, nextOffset: null },
      'GET /api/books?feed=hot': { configured: false, feed: 'hot', query: '', books: [], hasMore: false, nextOffset: null },
      'GET /api/requests/books/discover': { configured: false, rows: [] },
      'GET /api/audiobooks?sort=newest&limit=16': { configured: false, items: [], total: 0 },
      'GET /api/comics/recent?limit=20': { configured: false, items: [] },
      'GET /api/podcasts/recent-episodes?limit=20': { configured: false, items: [] },
      'GET /api/onboarding/cards?placement=discover': { cards: [] },
    });

    const onNavigate = vi.fn();
    const { user } = renderWithProviders(
      <FeaturesProvider available={new Set([FEATURE_IDS.moviesTv])}>
        <TitleActionsProvider
          csrfToken="csrf-1"
          userId={1}
          username="alice"
          isAdmin={false}
          navigate={onNavigate}
          initialSavedItems={[]}
          initialQuotas={[]}
          skipFetch
        >
          <DiscoverView
            active={true}
            isAdmin={false}
            csrfToken="csrf-1"
            userId={1}
            username="alice"
            availableFeatures={new Set([FEATURE_IDS.moviesTv])}
            onNavigate={onNavigate}
          />
        </TitleActionsProvider>
      </FeaturesProvider>,
    );

    const hboButton = await screen.findByRole('button', { name: 'HBO' });
    await user.click(hboButton);
    expect(window.location.hash).toBe('#/discover/browse/seerr-networks/49');

    const a24Button = await screen.findByRole('button', { name: 'A24' });
    await user.click(a24Button);
    expect(window.location.hash).toBe('#/discover/browse/seerr-studios/41077');
  });
});
