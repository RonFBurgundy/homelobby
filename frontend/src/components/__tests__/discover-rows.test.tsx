import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { useFocusedRow } from '../../hooks/useFocusedRow';
import { FeedRowFrame, ViewToolbar } from '../ui';
import { DiscoverView } from '../views/DiscoverView';
import { AddPlaylistModal } from '../views/requests/AddPlaylistModal';
import { TrackseerrConcertsTab } from '../views/requests/TrackseerrConcertsTab';
import { TrackseerrRequestsPanel } from '../views/requests/TrackseerrRequestsPanel';
import { ALL_FEATURES } from './all-features';

describe('FeedRowFrame focus-behind-title behavior', () => {
  it('renders focused row with title behind cards (z-0 text-white/10) and full card opacity', () => {
    const registerRowRef = vi.fn();
    const html = renderToStaticMarkup(
      <FeedRowFrame
        rowKey="trending-movies"
        title="Trending Movies"
        isFocused={true}
        registerRowRef={registerRowRef}
        cardDensity="poster"
        fullWidth
      >
        <div>Card 1</div>
      </FeedRowFrame>,
    );

    expect(html).toContain('data-focused="true"');
    expect(html).toContain('rail-scroll');
    expect(html).not.toContain('snap-mandatory');
    expect(html).toContain('z-0 text-white/10');
    expect(html).toContain('whitespace-nowrap overflow-hidden leading-none');
    expect(html).not.toContain('absolute right-0 top-1 z-30');
    expect(html).toContain('!hidden md:!inline-flex');
    expect(html).not.toContain('hidden sm:inline-flex');
    expect(html).toContain('calc(100cqi / 10.80)');
    expect(html).toContain('opacity-100');
    expect(html).toContain('Page Trending Movies left');
    expect(html).toContain('Page Trending Movies right');
    expect(html).toContain('margin-top:calc(-0.45 * clamp(');
    expect(html).not.toContain('flex items-end justify-between gap-3');
  });

  it('renders unfocused row with title in front (z-20 text-white/80) and dimmed cards', () => {
    const registerRowRef = vi.fn();
    const html = renderToStaticMarkup(
      <FeedRowFrame
        rowKey="trending-tv"
        title="Trending TV"
        isFocused={false}
        registerRowRef={registerRowRef}
        cardDensity="square"
      >
        <div>Album 1</div>
      </FeedRowFrame>,
    );

    expect(html).toContain('data-focused="false"');
    expect(html).toContain('z-20 text-white/80');
    expect(html).toContain('opacity-40 saturate-50');
    expect(html).toContain('calc(100cqi / 7.92)');
  });
});

describe('DiscoverView & TrackseerrConcertsTab SSR smoke', () => {
  it('renders DiscoverView empty/initial state with quick-filter input', () => {
    const html = renderToStaticMarkup(
      <DiscoverView
        availableFeatures={ALL_FEATURES}
        active={false}
        isAdmin={true}
        csrfToken="csrf-1"
        userId={1}
        onNavigate={vi.fn()}
      />,
    );

    expect(html).toContain('Search movies, TV, music &amp; books...');
    expect(html).toContain('flex-col gap-2.5');
    expect(html).toContain('sm:flex-row sm:items-center sm:justify-between');
    expect(html).toContain('>All<');
    expect(html).toContain('>Movies<');
    expect(html).toContain('>TV<');
    expect(html).toContain('>Music<');
    expect(html).toContain('>Books<');
    expect(html).toContain('h-8 whitespace-nowrap px-3 text-micro sm:text-xs');
    expect(html).toContain('Customize');
    expect(html).toContain('aria-label="Refresh discover feed"');
    expect(html).toContain('No Media Services Connected');
    expect(html).toContain('Configure Services');
  });

  it('renders DiscoverView with initialFilter="tv" without stacked second toolbar', () => {
    const html = renderToStaticMarkup(
      <DiscoverView
        availableFeatures={ALL_FEATURES}
        active={false}
        isAdmin={true}
        csrfToken="csrf-1"
        userId={1}
        initialFilter="tv"
        onNavigate={vi.fn()}
      />,
    );

    expect(html).toContain('Search TV shows...');
    expect(html).not.toContain('aria-label="Media type"');
    expect(html).not.toContain('name="seerr-search"');
  });

  it('renders ViewToolbar with canonical amber refresh button and non-wrapping right row', () => {
    const html = renderToStaticMarkup(
      <ViewToolbar
        left={<span>Left Bay</span>}
        right={<span>Right Slot</span>}
        onRefresh={vi.fn()}
        refreshLabel="Refresh test"
      />,
    );

    expect(html).toContain('Left Bay');
    expect(html).toContain('Right Slot');
    expect(html).toContain('flex-nowrap items-center justify-end gap-2');
    expect(html).toContain('aria-label="Refresh test"');
    expect(html).toContain('h-8 w-8 shrink-0 items-center justify-center p-0 text-amber');
  });

  it('renders TrackseerrRequestsPanel with Playlists & Concerts only (no Discover tab) and Add Playlist button', () => {
    const html = renderToStaticMarkup(
      <TrackseerrRequestsPanel
        active={false}
        csrfToken="csrf-1"
        userId={1}
        onOpenAccount={vi.fn()}
      />,
    );

    expect(html).toContain('Playlists');
    expect(html).toContain('Concerts');
    expect(html).not.toContain('>Discover<');
    expect(html).toContain('Add Playlist');
  });

  it('renders AddPlaylistModal dialog with URL/ID input and service selector', () => {
    const html = renderToStaticMarkup(
      <AddPlaylistModal
        open={true}
        submitting={false}
        onSubmit={vi.fn(async () => true)}
        onClose={vi.fn()}
      />,
    );

    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('Add Synced Playlist');
    expect(html).toContain('https://open.spotify.com/playlist/...');
    expect(html).toContain('Spotify');
    expect(html).toContain('Deezer');
    expect(html).toContain('YouTube Music');
  });

  it('renders TrackseerrConcertsTab with Concerts Near Me and Saved Shows sections', () => {
    const html = renderToStaticMarkup(
      <TrackseerrConcertsTab
        active={false}
        csrfToken="csrf-1"
        userId={1}
        onOpenAccount={vi.fn()}
      />,
    );

    expect(html).toContain('Concerts Near Me');
    expect(html).toContain('Saved Shows');
  });
});

describe('useFocusedRow immediate initial row focus', () => {
  function Probe({ rowKeys }: { readonly rowKeys: readonly string[] }): JSX.Element {
    const { focusedKey, registerRowRef } = useFocusedRow(rowKeys);
    return (
      <div data-focused-key={focusedKey ?? 'none'}>
        {rowKeys.map((key) => (
          <FeedRowFrame
            key={key}
            rowKey={key}
            title={key}
            isFocused={focusedKey === key}
            registerRowRef={registerRowRef}
          >
            <div>item</div>
          </FeedRowFrame>
        ))}
      </div>
    );
  }

  it('focuses the first row immediately on initial render and leaves subsequent rows unfocused', () => {
    const html = renderToStaticMarkup(<Probe rowKeys={['row-1', 'row-2', 'row-3']} />);
    expect(html).toContain('data-focused-key="row-1"');
    expect(html.match(/data-focused="true"/g)).toHaveLength(1);
    expect(html.match(/data-focused="false"/g)).toHaveLength(2);
  });

  it('resolves focusedKey to null when rowKeys is empty', () => {
    const html = renderToStaticMarkup(<Probe rowKeys={[]} />);
    expect(html).toContain('data-focused-key="none"');
  });

  it('toggles data-focused on memoized unified rows when focusedKey changes from row 1 to row 2', () => {
    interface MemoRowEntry {
      readonly key: string;
      readonly render: (
        isFocused: boolean,
        registerRowRef: (key: string, el: HTMLElement | null) => void,
      ) => JSX.Element;
    }

    const memoizedEntries: readonly MemoRowEntry[] = [
      {
        key: 'trending_movies',
        render: (isFocused, registerRow) => (
          <FeedRowFrame
            key="trending_movies"
            rowKey="trending_movies"
            title="Trending Movies"
            isFocused={isFocused}
            registerRowRef={registerRow}
          >
            <div>Movie 1</div>
          </FeedRowFrame>
        ),
      },
      {
        key: 'popular_movies',
        render: (isFocused, registerRow) => (
          <FeedRowFrame
            key="popular_movies"
            rowKey="popular_movies"
            title="Popular Movies"
            isFocused={isFocused}
            registerRowRef={registerRow}
          >
            <div>Movie 2</div>
          </FeedRowFrame>
        ),
      },
    ];

    const registerRowRef = vi.fn();

    const firstRender = renderToStaticMarkup(
      <div>
        {memoizedEntries.map((entry) =>
          entry.render('trending_movies' === entry.key, registerRowRef),
        )}
      </div>,
    );
    expect(firstRender).toMatch(/aria-label="Trending Movies"[^>]*data-focused="true"/);
    expect(firstRender).toMatch(/aria-label="Popular Movies"[^>]*data-focused="false"/);

    // Same memoized entries reference, focusedKey updated to second row (e.g. via pointerenter)
    const secondRender = renderToStaticMarkup(
      <div>
        {memoizedEntries.map((entry) =>
          entry.render('popular_movies' === entry.key, registerRowRef),
        )}
      </div>,
    );
    expect(secondRender).toMatch(/aria-label="Trending Movies"[^>]*data-focused="false"/);
    expect(secondRender).toMatch(/aria-label="Popular Movies"[^>]*data-focused="true"/);
  });
});
