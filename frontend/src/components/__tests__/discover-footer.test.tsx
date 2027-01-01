import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SeerrRequestsPanel } from '../views/requests/SeerrRequestsPanel';
import { DiscoverView } from '../views/DiscoverView';
import type { DiscoverFilter } from '../../discover/filters';
import { ALL_FEATURES } from './all-features';

function renderDiscover(initialFilter?: DiscoverFilter): string {
  return renderToStaticMarkup(
    <DiscoverView
      availableFeatures={ALL_FEATURES}
      active={false}
      isAdmin={true}
      csrfToken="csrf-1"
      userId={1}
      initialFilter={initialFilter}
      onNavigate={vi.fn()}
    />,
  );
}

/** The footer must be the final element before its scroll container closes. */
function expectFooterLastInScroll(html: string): void {
  const footerStart = html.indexOf('<footer');
  const footerEnd = html.indexOf('</footer>');
  expect(footerStart).toBeGreaterThan(html.indexOf('overflow-y-auto'));
  expect(footerEnd).toBeGreaterThan(footerStart);
  expect(html.slice(footerEnd + '</footer>'.length).startsWith('</div>')).toBe(true);
  expect(html.match(/<footer/g)).toHaveLength(1);
}

describe('Discover footer placement', () => {
  it.each<DiscoverFilter | undefined>([undefined, 'movies', 'tv', 'music', 'books'])(
    'is the last element of the scroll container in the %s view',
    (filter) => {
      const html = renderDiscover(filter);
      expectFooterLastInScroll(html);
      expect(html).toContain('Status lights');
    },
  );

  it('is not part of the toolbar any more (no help popover key)', () => {
    const html = renderDiscover();
    // The eye is the only popover key in the row.
    expect(html.match(/aria-haspopup/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Filters"');
    expect(html.indexOf('<footer')).toBeGreaterThan(html.indexOf('aria-label="Refresh discover feed"'));
  });
});

describe('SeerrRequestsPanel trailingContent', () => {
  it('renders after leadingRows as the last child of the scroll area, and not when absent', () => {
    const html = renderToStaticMarkup(
      <SeerrRequestsPanel
        active={false}
        csrfToken={null}
        userId={1}
        mediaType="movie"
        hideToolbar
        leadingRows={<p>LEADING</p>}
        trailingContent={<footer>TRAILING</footer>}
      />,
    );
    expect(html.indexOf('TRAILING')).toBeGreaterThan(html.indexOf('LEADING'));
    expect(html.indexOf('TRAILING')).toBeGreaterThan(html.indexOf('overflow-y-auto'));
    expect(html).toContain('TRAILING</footer></div>');
    const without = renderToStaticMarkup(
      <SeerrRequestsPanel active={false} csrfToken={null} userId={1} mediaType="movie" hideToolbar />,
    );
    expect(without).not.toContain('TRAILING');
  });

  it('renders 3 poster-rail skeletons and no genre strip above trailingContent on initial active paint', () => {
    const html = renderToStaticMarkup(
      <SeerrRequestsPanel
        active={true}
        csrfToken={null}
        userId={1}
        mediaType="movie"
        hideToolbar
        trailingContent={<footer>TRAILING</footer>}
      />,
    );
    expect(html).not.toContain('aria-label="Loading genres"');
    expect(html).toContain('aria-label="Loading discovery"');
    expect(html).toContain('Trending movies');
    expect(html).toContain('Popular movies');
    expect(html).toContain('Upcoming movies');
    expect(html).not.toContain('Loading discovery…');
    expect(html.indexOf('TRAILING')).toBeGreaterThan(html.indexOf('Upcoming movies'));
  });
});
