import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { MediaBackendInfo, QuotaGroup, SeerrMediaItem } from '@homelobby/shared';
import { FeaturesProvider } from '../../features';
import { MediaPosterCard } from '../../components/media/MediaPosterCard';
import { ToastProvider } from '../../components/ui';
import { addToSeerrWatchlist, removeFromSeerrWatchlist } from '../../services';
import {
  TitleActionsProvider,
  createDefaultTitleActionRegistry,
  mediaAdapter,
  seerrMediaActionTarget,
} from '../index';
import { makeTestContext } from './__fixtures__/context';

const BACKEND = (watchlist: boolean): MediaBackendInfo => ({
  id: 'seerr',
  label: 'Seerr',
  capabilities: { editSeasons: true, request4k: true, cancelOwn: true, watchlist },
  viewer: { request4kMovie: true, request4kTv: true },
});

const ITEM: SeerrMediaItem = {
  id: 603,
  mediaType: 'movie',
  title: 'The Matrix',
  overview: '',
  releaseDate: '1999-03-31',
  posterUrl: null,
  voteAverage: 8.2,
  status: 'unknown',
};

const DETAIL = {
  id: 603,
  mediaType: 'movie' as const,
  title: 'The Matrix',
  tagline: null,
  overview: '',
  posterUrl: null,
  backdropUrl: null,
  releaseDate: null,
  runtime: null,
  voteAverage: null,
  genres: [],
  status: 'unknown' as const,
  status4k: 'unknown' as const,
  releaseStatus: null,
  seasons: [],
  trailerUrl: null,
};

function watchlistApi(on: boolean) {
  return { has: vi.fn(() => on), isBusy: vi.fn(() => false), toggle: vi.fn(async () => undefined) };
}

describe('watchlist save action', () => {
  it('exists in the title window tool row only when the backend declares the capability', () => {
    const registry = createDefaultTitleActionRegistry();
    const target = seerrMediaActionTarget(DETAIL);
    const without = makeTestContext({ mediaBackend: BACKEND(false) });
    expect(registry.resolve(target, 'window', without).map((i) => i.id)).not.toContain('save');
    const withCap = makeTestContext({ mediaBackend: BACKEND(true) });
    const [save] = registry.resolve(target, 'window', withCap).filter((i) => i.id === 'save');
    expect(save?.label).toBe('Add to watchlist');

    const windowIds = (ctx: typeof withCap): string[] =>
      mediaAdapter.resolve(target, ctx).filter((i) => i.surfaces.includes('window')).map((i) => i.id);
    expect(windowIds(withCap)).toContain('save');
    expect(windowIds(without)).not.toContain('save');
  });

  it('toggles through the watchlist api: add when absent, remove when present, with a toast', async () => {
    const add = watchlistApi(false);
    const [addItem] = mediaAdapter
      .resolve(seerrMediaActionTarget(DETAIL), makeTestContext({ mediaBackend: BACKEND(true), watchlist: add }))
      .filter((i) => i.id === 'save');
    await addItem?.onRun?.();
    expect(add.toggle).toHaveBeenCalledWith('movie', 603);

    const remove = watchlistApi(true);
    const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
    const [removeItem] = mediaAdapter
      .resolve(seerrMediaActionTarget(DETAIL), makeTestContext({ mediaBackend: BACKEND(true), watchlist: remove, toast }))
      .filter((i) => i.id === 'save');
    expect(removeItem).toMatchObject({ label: 'On watchlist', active: true });
    await removeItem?.onRun?.();
    expect(remove.toggle).toHaveBeenCalledWith('movie', 603);
    expect(toast.success).toHaveBeenCalledWith('Removed from watchlist.');
  });

  it('writes through POST and DELETE /api/requests/media/watchlist with the CSRF token', async () => {
    const ok = (): Response => new Response(JSON.stringify({ ok: true }), { status: 200 });
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => ok());
    await addToSeerrWatchlist({ tmdbId: 603, mediaType: 'movie' }, 'csrf-1', fetchMock);
    await removeFromSeerrWatchlist(603, 'csrf-1', fetchMock);
    const [post, del] = fetchMock.mock.calls;
    expect(post?.[0]).toBe('/api/requests/media/watchlist');
    expect(post?.[1]).toMatchObject({ method: 'POST', body: JSON.stringify({ tmdbId: 603, mediaType: 'movie' }) });
    expect((post?.[1]?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-1');
    expect(del?.[0]).toBe('/api/requests/media/watchlist/603');
    expect(del?.[1]).toMatchObject({ method: 'DELETE' });
  });
});

const QUOTAS: QuotaGroup[] = [
  {
    integration: 'seerr',
    label: 'Movies & TV',
    buckets: [
      { kind: 'movie', label: 'Movies', bucket: { limit: 5, used: 3, remaining: 2, days: 7, restricted: false } },
    ],
  },
] as QuotaGroup[];

describe('Discover poster card stays clean', () => {
  it('renders only the open button with no quick-request tools or overflow menu', () => {
    const html = renderToStaticMarkup(
      <FeaturesProvider available={new Set(['movies_tv'])}>
        <ToastProvider>
          <TitleActionsProvider
            csrfToken="csrf-1"
            userId={1}
            isAdmin={false}
            navigate={vi.fn()}
            mediaBackend={BACKEND(true)}
            initialQuotas={QUOTAS}
            skipFetch
          >
            <MediaPosterCard item={ITEM} onOpen={vi.fn()} onQuickRequest={vi.fn()} />
          </TitleActionsProvider>
        </ToastProvider>
      </FeaturesProvider>,
    );
    expect(html).not.toContain('data-art-zone="tools"');
    expect(html).not.toContain('data-art-zone="menu"');
    expect(html).not.toContain('aria-haspopup="menu"');
    const buttons = html.match(/<button[\s\S]*?<\/button>/g) ?? [];
    expect(buttons).toHaveLength(1);
    expect(html).toContain('aria-label="The Matrix"');
  });
});
