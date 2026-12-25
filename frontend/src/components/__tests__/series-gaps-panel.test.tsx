import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { CollectionGapsResponse, SeriesGap } from '@homelobby/shared';
import { SeriesGapsList, type SeriesGapsListProps } from '../views/SeriesGapsPanel';

const gap: SeriesGap = {
  sourceId: 'shelfmark',
  seriesId: 'acotar',
  seriesName: 'A Court of Thorns and Roses',
  author: 'Sarah J. Maas',
  contentType: 'ebook',
  owned: [{ position: 1, title: 'A Court of Thorns and Roses' }],
  missing: [
    { position: 2, title: 'A Court of Mist and Fury', providerId: '428929', provider: 'hardcover', contentType: 'ebook', year: 2016, requested: false },
    { position: 3, title: 'A Court of Wings and Ruin', providerId: '428930', provider: 'hardcover', contentType: 'ebook', year: 2017, requested: true },
  ],
};

const ready = (over: Partial<CollectionGapsResponse> = {}): CollectionGapsResponse => ({
  sources: [{ id: 'shelfmark', label: 'Shelfmark', state: 'ready', reason: null }],
  series: [gap],
  pending: 0,
  generatedAt: '2026-12-23T00:00:00+00:00',
  ...over,
});

function render(over: Partial<SeriesGapsListProps> = {}): string {
  return renderToStaticMarkup(
    <SeriesGapsList
      format="ebook"
      data={ready()}
      loadError={null}
      refreshing={false}
      canRefresh={false}
      canRequest
      requested={new Set()}
      busy={new Set()}
      requestErrors={{}}
      onRefresh={vi.fn()}
      onRequest={vi.fn()}
      {...over}
    />,
  );
}

describe('SeriesGapsList', () => {
  it('lists each series with its missing volumes and a Request button', () => {
    const html = render();
    expect(html).toContain('A Court of Thorns and Roses');
    expect(html).toContain('Sarah J. Maas');
    expect(html).toContain('1 in library, 2 missing');
    expect(html).toContain('A Court of Mist and Fury');
    expect(html).toContain('aria-label="Request A Court of Mist and Fury"');
  });

  it('shows a volume as Requested instead of a button when it is already requested', () => {
    const html = render();
    expect(html).not.toContain('aria-label="Request A Court of Wings and Ruin"');
    expect(html).toContain('Requested</span>');
    const after = render({ requested: new Set(['ebook:428929']) });
    expect(after).not.toContain('aria-label="Request A Court of Mist and Fury"');
  });

  it('only lists series in the tab format', () => {
    expect(render({ format: 'audiobook' })).not.toContain('A Court of Mist and Fury');
  });

  it('offers Refresh to admins only, showing the wait note before series load and spinning in place once shown', () => {
    expect(render()).not.toContain('Refresh');
    expect(render({ canRefresh: true })).toContain('Refresh');
    const initialWorking = render({ data: ready({ series: [], pending: 3 }) });
    expect(initialWorking).toContain('This can take a couple of minutes');
    const workingWithSeries = render({ canRefresh: true, data: ready({ pending: 3 }) });
    expect(workingWithSeries).not.toContain('This can take a couple of minutes');
    expect(workingWithSeries).toContain('animate-spin');
  });

  it('shows the reason when the source is unavailable', () => {
    const html = render({
      data: ready({
        series: [],
        sources: [{ id: 'shelfmark', label: 'Shelfmark', state: 'unavailable', reason: 'Missing-volume reports need Shelfmark 1.9 or newer.' }],
      }),
    });
    expect(html).toContain('Shelfmark: Missing-volume reports need Shelfmark 1.9 or newer.');
    expect(html).not.toContain('No missing volumes');
  });

  it('shows the not-set-up and the nothing-missing states', () => {
    expect(render({ data: ready({ series: [], sources: [] }) })).toContain('Nothing is set up');
    expect(render({ data: ready({ series: [] }) })).toContain('No missing volumes');
  });

  it('shows a request error next to the volume and disables Request without a session token', () => {
    const html = render({ requestErrors: { 'ebook:428929': 'Request limit reached' }, canRequest: false });
    expect(html).toContain('Request limit reached');
    expect(html).toMatch(/aria-label="Request A Court of Mist and Fury"[^>]*disabled|disabled=""[^>]*aria-label="Request A Court of Mist/);
  });
});
