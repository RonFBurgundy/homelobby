import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { MediaBackendInfo, SeerrMediaDetail, SeerrSeasonInfo } from '@homelobby/shared';
import { FeaturesProvider } from '../../features';
import { ToastProvider } from '../ui';
import { TitleActionsProvider } from '../../actions';
import {
  SeerrMediaDetailModal,
  SeerrSeasonPicker,
  closeInlineRequestPanel,
  computePickerSummary,
  filterValidSelection,
  formatPickerSubmitLabel,
  getSelectableSeasonNumbers,
  handleInlineRequestPanelEscape,
  toggleSeasonInSelection,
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

const MIXED_SEASONS: readonly SeerrSeasonInfo[] = [
  { seasonNumber: 0, name: 'Specials', episodeCount: 3, airDate: null, status: 'unknown' },
  { seasonNumber: 1, name: 'Season 1', episodeCount: 9, airDate: '2022-02-18', status: 'available' },
  { seasonNumber: 2, name: 'Season 2', episodeCount: 10, airDate: '2025-01-17', status: 'pending' },
  { seasonNumber: 3, name: 'Season 3', episodeCount: 8, airDate: null, status: 'unknown' },
  { seasonNumber: 4, name: 'Season 4', episodeCount: 12, airDate: null, status: 'partially_available' },
];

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
  seasons: [...MIXED_SEASONS],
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

describe('TV request picker', () => {
  it('renders Request… with no split menu and no Request all seasons text in TV modal', () => {
    const html = renderWithBackend(
      <SeerrMediaDetailModal
        open
        detail={TV_DETAIL}
        loading={false}
        error={null}
        submitting={false}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onSubmitRequest={vi.fn(async () => null)}
      />,
      SEERR_BACKEND,
    );

    expect(html).toContain('Request…');
    expect(html).not.toContain('aria-label="More request options"');
    expect(html).not.toContain('Request all seasons');
    expect(html).not.toContain('Request in 4K');
  });

  it('opens with zero seasons selected, disables available/requested/specials seasons, and disables confirm until selection', () => {
    const html = renderToStaticMarkup(
      <SeerrSeasonPicker
        seasons={MIXED_SEASONS}
        selectedSeasons={[]}
        request4k={false}
        supports4k={true}
        submitting={false}
        quotaLeft={2}
        onToggleSeason={vi.fn()}
        onSelectAllMissing={vi.fn()}
        onClear={vi.fn()}
        onToggle4k={vi.fn()}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    // Nothing ticked on open
    expect(html).not.toContain('checked=""');
    expect(html).toContain('Select all missing');
    expect(html).toContain('Clear');
    expect(html).toContain('Cancel');

    // Confirm disabled with reason and quota suffix
    expect(html).toContain('Request 0 seasons · 0 episodes · 2 left');
    expect(html).toContain('title="Pick at least one season"');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*title="Pick at least one season"/);

    // Available (S1), requested (S2), and Specials (S0) are disabled; S3 & S4 are enabled
    expect(html).toMatch(/name="seerr-season-0"[^>]*disabled=""/);
    expect(html).toMatch(/name="seerr-season-1"[^>]*disabled=""/);
    expect(html).toMatch(/name="seerr-season-2"[^>]*disabled=""/);
    expect(html).not.toMatch(/name="seerr-season-3"[^>]*disabled=""/);
    expect(html).not.toMatch(/name="seerr-season-4"[^>]*disabled=""/);
  });

  it('shows season and episode counts in submit label and enables button once seasons are selected', () => {
    const html = renderToStaticMarkup(
      <SeerrSeasonPicker
        seasons={MIXED_SEASONS}
        selectedSeasons={[3, 4]}
        request4k={false}
        supports4k={false}
        submitting={false}
        quotaLeft={null}
        onToggleSeason={vi.fn()}
        onSelectAllMissing={vi.fn()}
        onClear={vi.fn()}
        onToggle4k={vi.fn()}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(html).toContain('Request 2 seasons · 20 episodes');
    expect(html).not.toContain('Pick at least one season');
    expect(html).not.toContain('name="seerr-request-4k"');
  });

  it('renders 4K toggle only when supports4k is true and makes all regular seasons selectable in 4K mode', () => {
    const with4k = renderToStaticMarkup(
      <SeerrSeasonPicker
        seasons={MIXED_SEASONS}
        selectedSeasons={[]}
        request4k={true}
        supports4k={true}
        submitting={false}
        quotaLeft={null}
        onToggleSeason={vi.fn()}
        onSelectAllMissing={vi.fn()}
        onClear={vi.fn()}
        onToggle4k={vi.fn()}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(with4k).toContain('name="seerr-request-4k"');
    expect(with4k).not.toMatch(/name="seerr-season-1"[^>]*disabled=""/);
    expect(with4k).not.toMatch(/name="seerr-season-2"[^>]*disabled=""/);
    expect(with4k).toMatch(/name="seerr-season-0"[^>]*disabled=""/);

    const without4k = renderWithBackend(
      <SeerrMediaDetailModal
        open
        detail={TV_DETAIL}
        loading={false}
        error={null}
        submitting={false}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onSubmitRequest={vi.fn(async () => null)}
      />,
      OMBI_BACKEND,
    );
    expect(without4k).not.toContain('name="seerr-request-4k"');
  });

  it('picker selection helpers compute missing seasons, totals, and 4K filtering accurately', () => {
    expect(getSelectableSeasonNumbers(MIXED_SEASONS, false)).toEqual([3, 4]);
    expect(getSelectableSeasonNumbers(MIXED_SEASONS, true)).toEqual([1, 2, 3, 4]);

    let sel = toggleSeasonInSelection([], 4);
    sel = toggleSeasonInSelection(sel, 3);
    expect(sel).toEqual([3, 4]);
    expect(computePickerSummary(MIXED_SEASONS, sel)).toEqual({ seasonCount: 2, episodeCount: 20 });
    expect(formatPickerSubmitLabel(2, 20, 2, false)).toBe('Request 2 seasons · 20 episodes · 2 left');
    expect(formatPickerSubmitLabel(1, 1, null, false)).toBe('Request 1 season · 1 episode');

    // Toggling 4K off drops seasons that are not missing in standard mode
    expect(filterValidSelection([1, 3], MIXED_SEASONS, false)).toEqual([3]);
  });

  it('hides TV 4K request affordance in modal when viewer.request4kTv is false even if movie 4K is true', () => {
    const allAvailableTv: SeerrMediaDetail = {
      ...TV_DETAIL,
      status: 'available',
      status4k: 'unknown',
      seasons: [
        { seasonNumber: 1, name: 'Season 1', episodeCount: 9, airDate: '2022-02-18', status: 'available' },
      ],
    };
    const movieOnlyBackend: MediaBackendInfo = {
      ...SEERR_BACKEND,
      viewer: { request4kMovie: true, request4kTv: false },
    };
    const tvOnlyBackend: MediaBackendInfo = {
      ...SEERR_BACKEND,
      viewer: { request4kMovie: false, request4kTv: true },
    };

    const movieOnlyHtml = renderWithBackend(
      <SeerrMediaDetailModal
        open
        detail={allAvailableTv}
        loading={false}
        error={null}
        submitting={false}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onSubmitRequest={vi.fn(async () => null)}
      />,
      movieOnlyBackend,
    );
    expect(movieOnlyHtml).not.toContain('Request…');
    expect(movieOnlyHtml).not.toContain('name="seerr-request-4k"');

    const tvOnlyHtml = renderWithBackend(
      <SeerrMediaDetailModal
        open
        detail={allAvailableTv}
        loading={false}
        error={null}
        submitting={false}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onSubmitRequest={vi.fn(async () => null)}
      />,
      tvOnlyBackend,
    );
    expect(tvOnlyHtml).toContain('Request…');
  });

  it('places inline season picker directly after tool rows, hides season chips, wires ARIA, and returns focus on Escape/Cancel', () => {
    const closedHtml = renderWithBackend(
      <SeerrMediaDetailModal
        open
        detail={TV_DETAIL}
        loading={false}
        error={null}
        submitting={false}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onSubmitRequest={vi.fn(async () => null)}
      />,
      SEERR_BACKEND,
    );

    expect(closedHtml).toContain('aria-expanded="false"');
    expect(closedHtml).toContain('aria-label="Seasons"');
    expect(closedHtml).not.toContain('role="region"');

    const openHtml = renderWithBackend(
      <SeerrMediaDetailModal
        open
        detail={TV_DETAIL}
        loading={false}
        error={null}
        submitting={false}
        csrfToken="csrf-1"
        initialSeasonPickerOpen
        onClose={vi.fn()}
        onSubmitRequest={vi.fn(async () => null)}
      />,
      SEERR_BACKEND,
    );

    const toolRowIdx = openHtml.indexOf('data-action-surface="window"');
    const regionIdx = openHtml.indexOf('role="region"');
    const overviewIdx = openHtml.indexOf(TV_DETAIL.overview);

    expect(toolRowIdx).toBeGreaterThan(-1);
    expect(regionIdx).toBeGreaterThan(toolRowIdx);
    expect(overviewIdx).toBeGreaterThan(regionIdx);

    // Compact seasons summary chips are hidden while the picker is open
    expect(openHtml).not.toContain('aria-label="Seasons"');

    // Panel ARIA and focus target wiring
    const controlsMatch = /aria-controls="([^"]+)"/.exec(openHtml);
    const regionIdMatch = /<section id="([^"]+)" role="region" aria-labelledby="([^"]+)"/.exec(openHtml);
    expect(controlsMatch?.[1]).toBeTruthy();
    expect(regionIdMatch?.[1]).toBe(controlsMatch?.[1]);
    expect(openHtml).toContain('aria-expanded="true"');
    expect(openHtml).toContain(`id="${regionIdMatch?.[2]}" tabindex="-1"`);
    expect(openHtml).toContain('Choose seasons');

    // Pure Cancel and Escape handlers close panel and restore focus without scrolling
    const focus = vi.fn();
    const closeState = vi.fn();
    closeInlineRequestPanel(closeState, { focus });
    expect(closeState).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });

    const preventDefault = vi.fn();
    const stopPropagation = vi.fn();
    const handled = handleInlineRequestPanelEscape(
      { key: 'Escape', preventDefault, stopPropagation },
      closeState,
      { focus },
    );
    expect(handled).toBe(true);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(closeState).toHaveBeenCalledTimes(2);
    expect(focus).toHaveBeenCalledTimes(2);
  });
});
