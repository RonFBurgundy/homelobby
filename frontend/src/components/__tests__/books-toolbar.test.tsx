import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { BookCollectionSummary } from '@homelobby/shared';
import {
  BooksModeTabs,
  CollectionFilterControl,
} from '../views/BooksView';

const SHELVES: readonly BookCollectionSummary[] = [
  { id: '1', kind: 'shelf', name: 'Sci-Fi Classics', itemCount: 12 },
  { id: '2', kind: 'shelf', name: 'History', itemCount: 5 },
];

const SERIES: readonly BookCollectionSummary[] = [
  { id: '10', kind: 'series', name: 'Dune Chronicles', itemCount: 6 },
  { id: '11', kind: 'series', name: 'Foundation', itemCount: null },
];

function renderControl(
  overrides: Partial<Parameters<typeof CollectionFilterControl>[0]> = {},
): string {
  return renderToStaticMarkup(
    <CollectionFilterControl
      shelves={SHELVES}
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

describe('CollectionFilterControl', () => {
  it('renders the filter eye-button with aria-expanded="false" and no dropdown by default', () => {
    const html = renderControl();
    expect(html).toContain('aria-label="Filter by shelf or series"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('data-active="false"');
    expect(html).not.toContain('Shelves and series filter');
    expect(html).not.toContain('Sci-Fi Classics');
  });

  it('opens the searchable collections dropdown when open is true', () => {
    const html = renderControl({ open: true });
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-label="Shelves and series filter"');
    expect(html).toContain('aria-label="Filter shelves and series"');
    expect(html).toContain('Sci-Fi Classics (12)');
    expect(html).toContain('History (5)');
    expect(html).toContain('Dune Chronicles (6)');
    expect(html).toContain('Foundation');
  });

  it('filters shelves and series case-insensitively by the dropdown search query', () => {
    const html = renderControl({ open: true, query: 'dune' });
    expect(html).toContain('Dune Chronicles (6)');
    expect(html).not.toContain('Sci-Fi Classics');
    expect(html).not.toContain('History');
    expect(html).not.toContain('Foundation');
  });

  it('shows an empty state when no shelves or series match the query', () => {
    const html = renderControl({ open: true, query: 'nonexistent' });
    expect(html).toContain('No matching shelves or series.');
  });

  it('marks the eye-button active with count and shows Clear filter when a collection is selected', () => {
    const html = renderControl({ open: true, selected: SHELVES[0] ?? null });
    expect(html).toContain('data-active="true"');
    expect(html).toContain('(1)');
    expect(html).toContain('Clear filter');
  });
});

describe('BooksModeTabs', () => {
  it('renders New, Popular, All Books, Saved, and My Downloads tabs', () => {
    const html = renderToStaticMarkup(
      <BooksModeTabs
        activeMode="new"
        showingSearch={false}
        hasSelectedCollection={false}
        savedCount={3}
        downloadsCount={2}
        onSelectMode={() => undefined}
      />,
    );
    expect(html).toContain('New');
    expect(html).toContain('Popular');
    expect(html).toContain('All Books');
    expect(html).toContain('Saved (3)');
    expect(html).toContain('My Downloads (2)');
    expect(html).toContain('data-active="true"');
  });
});
