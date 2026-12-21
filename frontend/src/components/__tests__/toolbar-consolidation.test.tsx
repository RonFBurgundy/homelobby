import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AudiobookCollection } from '@homelobby/shared';
import {
  AudiobookCollectionFilterControl,
  AudiobooksView,
} from '../views/AudiobooksView';
import { DiscoverView } from '../views/DiscoverView';

const COLLECTIONS: readonly AudiobookCollection[] = [
  { id: 'c1', kind: 'collection', name: 'Sci-Fi Favorites', description: null, itemCount: 8, items: [] },
  { id: 'c2', kind: 'collection', name: 'Biographies', description: null, itemCount: 3, items: [] },
];

const SERIES: readonly AudiobookCollection[] = [
  { id: 's1', kind: 'series', name: 'Dune Saga', description: null, itemCount: 6, items: [] },
  { id: 's2', kind: 'series', name: 'The Expanse', description: null, itemCount: 9, items: [] },
];

function renderAudiobookFilterControl(
  overrides: Partial<Parameters<typeof AudiobookCollectionFilterControl>[0]> = {},
): string {
  return renderToStaticMarkup(
    <AudiobookCollectionFilterControl
      collections={COLLECTIONS}
      series={SERIES}
      selected={null}
      open={false}
      query=""
      onQueryChange={() => undefined}
      onToggle={() => undefined}
      onClose={() => undefined}
      onSelect={() => undefined}
      onClear={() => undefined}
      {...overrides}
    />,
  );
}

describe('DiscoverView toolbar customize button', () => {
  it('renders the customize icon button with aria-label and no visible "Customize" label', () => {
    const html = renderToStaticMarkup(
      <DiscoverView
        active={false}
        isAdmin={false}
        csrfToken={null}
        userId={null}
        onNavigate={() => undefined}
        availableFeatures={new Set()}
      />,
    );
    expect(html).toContain('aria-label="Customize Discover rows"');
    expect(html).toContain('title="Customize Discover rows"');
    expect(html).toContain('lucide-sliders-horizontal');
    expect(html).not.toMatch(/>\s*Customize\s*<\/button>/);
  });
});

describe('AudiobookCollectionFilterControl', () => {
  it('renders the eye-button with aria-expanded="false" and hides the collections strip by default', () => {
    const html = renderAudiobookFilterControl();
    expect(html).toContain('aria-label="Filter by collection or series"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('data-active="false"');
    expect(html).not.toContain('Collections and series filter');
    expect(html).not.toContain('Audiobook Collections and Series');
    expect(html).not.toContain('Sci-Fi Favorites');
  });

  it('opens the searchable collections dropdown when open is true', () => {
    const html = renderAudiobookFilterControl({ open: true });
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-label="Collections and series filter"');
    expect(html).toContain('aria-label="Filter collections and series"');
    expect(html).toContain('Audiobook Collections and Series');
    expect(html).toContain('Sci-Fi Favorites (8)');
    expect(html).toContain('Biographies (3)');
    expect(html).toContain('Dune Saga (6)');
    expect(html).toContain('The Expanse (9)');
  });

  it('filters collections and series case-insensitively by the dropdown search query', () => {
    const html = renderAudiobookFilterControl({ open: true, query: 'dune' });
    expect(html).toContain('Dune Saga (6)');
    expect(html).not.toContain('Sci-Fi Favorites');
    expect(html).not.toContain('Biographies');
    expect(html).not.toContain('The Expanse');
  });

  it('shows an empty state when no collections or series match the query', () => {
    const html = renderAudiobookFilterControl({ open: true, query: 'nonexistent' });
    expect(html).toContain('No matching collections or series.');
  });

  it('marks the eye-button active with count and shows Clear filter when a collection is selected', () => {
    const html = renderAudiobookFilterControl({
      open: true,
      selected: COLLECTIONS[0] ?? null,
    });
    expect(html).toContain('data-active="true"');
    expect(html).toContain('(1)');
    expect(html).toContain('Clear filter');
  });
});

describe('AudiobooksView', () => {
  it('does not render an always-visible collections strip when showCollectionFilter is false', () => {
    const html = renderToStaticMarkup(
      <AudiobooksView availableFeatures={new Set()} userId={null} />,
    );
    expect(html).not.toContain('Audiobook Collections and Series');
  });
});
