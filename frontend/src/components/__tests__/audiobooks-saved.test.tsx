import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AudiobookCollection, AudiobookItem, SavedItem } from '@homelobby/shared';
import { FeaturesProvider } from '../../features';
import {
  deleteSavedItem,
  fetchSavedItems,
  saveItem,
} from '../../services/savedItemsApi';
import { AudiobookCoverCard, AudiobookDetailModal } from '../media';
import {
  parseAudiobookSeriesPosition,
  sortAudiobooksBySeriesPosition,
} from '../media/AudiobookDetailModal';
import { findAudiobookSeries, SavedAudiobooksGrid } from '../views/AudiobooksView';
import { ALL_FEATURES } from './all-features';

const SAMPLE_AUDIOBOOK: AudiobookItem = {
  id: 'ab-1',
  libraryId: 'lib-1',
  title: 'Project Hail Mary',
  subtitle: null,
  authors: ['Andy Weir'],
  narrators: ['Ray Porter'],
  seriesName: null,
  description: 'A lone astronaut must save the earth.',
  publishedYear: '2021',
  durationSeconds: 58200,
  numChapters: 30,
  addedAt: '2026-04-01T12:00:00.000Z',
  genres: ['Sci-Fi'],
  coverUrl: 'https://example.com/hail-mary.jpg',
  downloadUrl: '/api/audiobooks/ab-1/download',
};

const SAMPLE_SAVED_ITEMS: readonly SavedItem[] = [
  {
    kind: 'audiobook',
    itemId: 'ab-1',
    title: 'Project Hail Mary',
    authors: ['Andy Weir'],
    coverUrl: 'https://example.com/hail-mary.jpg',
    savedAt: '2026-04-01T12:00:00.000Z',
  },
  {
    kind: 'audiobook',
    itemId: 'ab-2',
    title: 'Dune',
    authors: ['Frank Herbert', 'Brian Herbert'],
    coverUrl: null,
    savedAt: '2026-04-02T12:00:00.000Z',
  },
];

describe('SavedAudiobooksGrid', () => {
  it('renders empty state when no saved items exist', () => {
    const html = renderToStaticMarkup(
      <SavedAudiobooksGrid items={[]} onUnsave={vi.fn()} />,
    );
    expect(html).toContain('Nothing saved yet.');
  });

  it('renders one card per SavedItem with title, authors, and unsave button', () => {
    const html = renderToStaticMarkup(
      <SavedAudiobooksGrid items={SAMPLE_SAVED_ITEMS} onUnsave={vi.fn()} />,
    );
    expect(html).toContain('Project Hail Mary');
    expect(html).toContain('Andy Weir');
    expect(html).toContain('Dune');
    expect(html).toContain('Frank Herbert, Brian Herbert');
    expect(html).toContain('aria-label="Remove Project Hail Mary from saved"');
    expect(html).toContain('aria-label="Remove Dune from saved"');
    expect(html).toContain('aria-pressed="true"');
  });
});

describe('AudiobookCoverCard save tool button', () => {
  it('omits the save tool button when onToggleSaved is not supplied', () => {
    const html = renderToStaticMarkup(
      <AudiobookCoverCard item={SAMPLE_AUDIOBOOK} onOpen={vi.fn()} />,
    );
    expect(html).not.toContain('Save audiobook');
    expect(html).not.toContain('Remove from saved');
  });

  it('renders save tool button with aria-pressed="false" when not saved', () => {
    const html = renderToStaticMarkup(
      <AudiobookCoverCard
        item={SAMPLE_AUDIOBOOK}
        onOpen={vi.fn()}
        saved={false}
        onToggleSaved={vi.fn()}
      />,
    );
    expect(html).toContain('aria-label="Save audiobook"');
    expect(html).toContain('aria-pressed="false"');
  });

  it('renders save tool button with aria-pressed="true" when saved', () => {
    const html = renderToStaticMarkup(
      <AudiobookCoverCard
        item={SAMPLE_AUDIOBOOK}
        onOpen={vi.fn()}
        saved={true}
        onToggleSaved={vi.fn()}
      />,
    );
    expect(html).toContain('aria-label="Remove from saved"');
    expect(html).toContain('aria-pressed="true"');
  });
});

describe('AudiobookDetailModal save button', () => {
  it('renders Save button with aria-pressed="false" when not saved', () => {
    const html = renderToStaticMarkup(
      <FeaturesProvider available={ALL_FEATURES}>
        <AudiobookDetailModal
          item={SAMPLE_AUDIOBOOK}
          onClose={vi.fn()}
          csrfToken="csrf-123"
          saved={false}
          onToggleSaved={vi.fn()}
        />
      </FeaturesProvider>,
    );
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('>Save<');
  });

  it('renders Saved button with aria-pressed="true" when saved', () => {
    const html = renderToStaticMarkup(
      <FeaturesProvider available={ALL_FEATURES}>
        <AudiobookDetailModal
          item={SAMPLE_AUDIOBOOK}
          onClose={vi.fn()}
          csrfToken="csrf-123"
          saved={true}
          onToggleSaved={vi.fn()}
        />
      </FeaturesProvider>,
    );
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('>Saved<');
  });
});

describe('findAudiobookSeries', () => {
  const book1: AudiobookItem = { ...SAMPLE_AUDIOBOOK, id: 'ab-10', title: 'Dune', seriesName: 'Dune Chronicles #1' };
  const book2: AudiobookItem = { ...SAMPLE_AUDIOBOOK, id: 'ab-11', title: 'Dune Messiah', seriesName: 'Dune Chronicles #2' };
  const seriesList: readonly AudiobookCollection[] = [
    {
      id: 'ser-1',
      kind: 'series',
      name: 'Dune Chronicles',
      description: null,
      itemCount: 2,
      items: [book1, book2],
    },
  ];

  it('matches an audiobook by series membership', () => {
    expect(findAudiobookSeries(book1, seriesList)?.id).toBe('ser-1');
  });

  it('falls back to matching by seriesName with sequence suffix stripped', () => {
    const unlisted: AudiobookItem = { ...book1, id: 'ab-99', seriesName: 'Dune Chronicles #3' };
    expect(findAudiobookSeries(unlisted, seriesList)?.id).toBe('ser-1');
  });

  it('returns null when the audiobook does not belong to any known series', () => {
    expect(findAudiobookSeries(SAMPLE_AUDIOBOOK, seriesList)).toBeNull();
    expect(findAudiobookSeries(null, seriesList)).toBeNull();
  });

  it('orders series audiobooks by parsed numeric position with unnumbered items last', () => {
    const pos25: AudiobookItem = { ...book1, id: 'ab-25', title: 'Dune 2.5', seriesName: 'Dune Chronicles #2.5' };
    const pos10: AudiobookItem = { ...book1, id: 'ab-100', title: 'Dune 10', seriesName: 'Dune Chronicles #10' };
    const noPosA: AudiobookItem = { ...book1, id: 'ab-np1', title: 'Dune Companion A', seriesName: 'Dune Chronicles' };
    const noPosB: AudiobookItem = { ...book1, id: 'ab-np2', title: 'Dune Companion B', seriesName: null };

    expect(parseAudiobookSeriesPosition('Dune Chronicles #2.5')).toBe(2.5);
    expect(parseAudiobookSeriesPosition('Dune Chronicles')).toBeNull();
    expect(parseAudiobookSeriesPosition(null)).toBeNull();

    const ordered = sortAudiobooksBySeriesPosition([noPosA, pos10, book2, noPosB, pos25, book1]);
    expect(ordered.map((entry) => entry.id)).toEqual([
      'ab-10',
      'ab-11',
      'ab-25',
      'ab-100',
      'ab-np1',
      'ab-np2',
    ]);
  });
});

describe('savedItemsApi', () => {
  it('fetchSavedItems, saveItem, and deleteSavedItem parse SavedItemsResponse', async () => {
    const mockFetch: typeof fetch = vi.fn(async () =>
      new Response(JSON.stringify({ items: SAMPLE_SAVED_ITEMS }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const fetched = await fetchSavedItems(mockFetch);
    expect(fetched).toHaveLength(2);
    expect(mockFetch).toHaveBeenLastCalledWith(
      '/api/saved',
      expect.objectContaining({ method: 'GET', credentials: 'same-origin' }),
    );

    const saved = await saveItem(
      {
        kind: 'audiobook',
        itemId: 'ab-1',
        title: 'Project Hail Mary',
        authors: ['Andy Weir'],
        coverUrl: 'https://example.com/hail-mary.jpg',
      },
      'csrf-tok',
      mockFetch,
    );
    expect(saved).toHaveLength(2);
    expect(mockFetch).toHaveBeenLastCalledWith(
      '/api/saved',
      expect.objectContaining({
        method: 'PUT',
        headers: expect.objectContaining({ 'X-CSRF-Token': 'csrf-tok' }),
      }),
    );

    const deleted = await deleteSavedItem('audiobook', 'ab-1', 'csrf-tok', mockFetch);
    expect(deleted).toHaveLength(2);
    expect(mockFetch).toHaveBeenLastCalledWith(
      '/api/saved/audiobook/ab-1',
      expect.objectContaining({
        method: 'DELETE',
        headers: expect.objectContaining({ 'X-CSRF-Token': 'csrf-tok' }),
      }),
    );
  });
});
