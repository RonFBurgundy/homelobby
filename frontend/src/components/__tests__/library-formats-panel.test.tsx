import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AudiobookItem,
  BookItem,
  LibraryFormatMatch,
  LibraryItemResponse,
} from '@homelobby/shared';
import { FeaturesProvider } from '../../features';
import {
  AudiobookDetailModal,
  BookDetailModal,
  LibraryFormatsView,
  initialMatchStates,
  loadLibraryMatches,
  matchKey,
  otherFormatMatches,
  registerLibraryFormatSection,
  type LibraryFormatContext,
  type MatchState,
} from '../media';
import { ALL_FEATURES } from './all-features';

const AUDIOBOOK_MATCH: LibraryFormatMatch = {
  format: 'audiobook',
  sourceId: 'audiobookshelf',
  externalId: 'ab1',
};
const EBOOK_MATCH: LibraryFormatMatch = { format: 'ebook', sourceId: 'calibre-web', externalId: '42' };
const COMIC_MATCH: LibraryFormatMatch = { format: 'comic', sourceId: 'kavita', externalId: 'c1' };

const BOOK: BookItem = {
  id: 42,
  title: 'Project Hail Mary',
  authors: ['Andy Weir'],
  summary: 'A lone astronaut.',
  published: '2021-05-04',
  categories: [],
  hasCover: false,
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
};

const AUDIOBOOK: AudiobookItem = {
  id: 'ab1',
  libraryId: 'lib-1',
  title: 'Project Hail Mary',
  subtitle: null,
  authors: ['Andy Weir'],
  narrators: ['Ray Porter'],
  seriesName: null,
  description: 'A lone astronaut.',
  publishedYear: '2021',
  durationSeconds: 58200,
  numChapters: 30,
  addedAt: null,
  genres: [],
  coverUrl: 'https://example.com/c.jpg',
  downloadUrl: '/api/audiobooks/ab1/download',
};

const EBOOK_ENTRY: LibraryItemResponse = { format: 'ebook', sourceId: 'calibre-web', item: BOOK };
const AUDIO_ENTRY: LibraryItemResponse = {
  format: 'audiobook',
  sourceId: 'audiobookshelf',
  item: AUDIOBOOK,
};

const CTX: LibraryFormatContext = { csrfToken: 'csrf' };

function ebookPrimary(matches: LibraryFormatMatch[]): LibraryItemResponse {
  return { ...EBOOK_ENTRY, item: { ...BOOK, libraryMatches: matches } } as LibraryItemResponse;
}

function audiobookPrimary(matches: LibraryFormatMatch[]): LibraryItemResponse {
  return { ...AUDIO_ENTRY, item: { ...AUDIOBOOK, libraryMatches: matches } } as LibraryItemResponse;
}

function done(entry: LibraryItemResponse | null): MatchState {
  return { status: 'done', entry };
}

function renderView(
  primary: LibraryItemResponse,
  fetched: ReadonlyMap<string, MatchState>,
  requestSlot?: JSX.Element,
): string {
  return renderToStaticMarkup(
    createElement(LibraryFormatsView, { primary, ctx: CTX, fetched, requestSlot }),
  );
}

describe('LibraryFormatsView', () => {
  it('lists the ebook primary and its fetched audiobook with their download links', () => {
    const primary = ebookPrimary([AUDIOBOOK_MATCH]);
    const html = renderView(primary, new Map([[matchKey(AUDIOBOOK_MATCH), done(AUDIO_ENTRY)]]));
    expect(html).toContain('data-library-format="ebook"');
    expect(html).toContain('data-library-format="audiobook"');
    expect(html).toContain('/api/books/42/download/epub');
    expect(html).toContain('href="/api/audiobooks/ab1/download"');
    expect(html.indexOf('data-library-format="ebook"')).toBeLessThan(
      html.indexOf('data-library-format="audiobook"'),
    );
  });

  it('lists the audiobook primary and its fetched ebook', () => {
    const primary = audiobookPrimary([EBOOK_MATCH]);
    const html = renderView(primary, new Map([[matchKey(EBOOK_MATCH), done(EBOOK_ENTRY)]]));
    expect(html.indexOf('data-library-format="audiobook"')).toBeLessThan(
      html.indexOf('data-library-format="ebook"'),
    );
    expect(html).toContain('/api/books/42/download/epub');
    expect(html).toContain('href="/api/audiobooks/ab1/download"');
  });

  it('shows a labelled skeleton row while a match is loading and hides the request slot', () => {
    const primary = ebookPrimary([AUDIOBOOK_MATCH]);
    const html = renderView(primary, new Map(), createElement('button', null, 'Request Audiobook'));
    expect(html).toContain('aria-label="Loading Audiobook"');
    expect(html).not.toContain('Request Audiobook');
  });

  it('omits a match that resolved to null and keeps the request slot available', () => {
    const primary = ebookPrimary([AUDIOBOOK_MATCH]);
    const html = renderView(
      primary,
      new Map([[matchKey(AUDIOBOOK_MATCH), done(null)]]),
      createElement('button', null, 'Request Audiobook'),
    );
    expect(html).not.toContain('data-library-format="audiobook"');
    expect(html).toContain('data-library-format="ebook"');
    expect(html).toContain('Request Audiobook');
  });

  it('shows the request slot when there are no matches and hides it when a section rendered', () => {
    const slot = createElement('button', null, 'Request Audiobook');
    expect(renderView(ebookPrimary([]), new Map(), slot)).toContain('Request Audiobook');
    const withMatch = renderView(
      ebookPrimary([AUDIOBOOK_MATCH]),
      new Map([[matchKey(AUDIOBOOK_MATCH), done(AUDIO_ENTRY)]]),
      slot,
    );
    expect(withMatch).not.toContain('Request Audiobook');
  });

  it('skips a format with no registered section and warns once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const matches = [{ ...COMIC_MATCH, format: 'unregistered-format' }];
    const states = initialMatchStates(matches);
    initialMatchStates(matches);
    const html = renderView(ebookPrimary(matches), states);
    expect(html).not.toContain('unregistered-format');
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('renders a newly registered format without any change to the panel', () => {
    registerLibraryFormatSection({
      format: 'comic',
      label: 'Comic',
      icon: () => null,
      render: (entry) =>
        createElement('div', { 'data-library-format': 'comic' }, `comic via ${entry.sourceId}`),
    });
    const comicEntry = { format: 'comic', sourceId: 'kavita', item: BOOK } as unknown as LibraryItemResponse;
    const primary = ebookPrimary([COMIC_MATCH]);
    const html = renderView(primary, new Map([[matchKey(COMIC_MATCH), done(comicEntry)]]));
    expect(html).toContain('comic via kavita');
    expect(html).toContain('data-library-format="ebook"');
  });
});

describe('loadLibraryMatches', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('fetches each other-format match by source and id and settles results', async () => {
    const fetchItem = vi.fn(async () => AUDIO_ENTRY);
    const settled = new Map<string, LibraryItemResponse | null>();
    const primary = ebookPrimary([AUDIOBOOK_MATCH]);
    await loadLibraryMatches(otherFormatMatches(primary), {
      fetchItem,
      isCancelled: () => false,
      onSettled: (key, entry) => settled.set(key, entry),
    });
    expect(fetchItem).toHaveBeenCalledWith('audiobookshelf', 'ab1');
    expect(settled.get(matchKey(AUDIOBOOK_MATCH))).toBe(AUDIO_ENTRY);
  });

  it('never fetches a match of the primary format', () => {
    expect(otherFormatMatches(ebookPrimary([EBOOK_MATCH, AUDIOBOOK_MATCH]))).toEqual([
      AUDIOBOOK_MATCH,
    ]);
  });

  it('logs a failed fetch and settles it as null', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const settled = new Map<string, LibraryItemResponse | null>();
    await loadLibraryMatches([AUDIOBOOK_MATCH], {
      fetchItem: async () => {
        throw new Error('boom');
      },
      isCancelled: () => false,
      onSettled: (key, entry) => settled.set(key, entry),
    });
    expect(settled.get(matchKey(AUDIOBOOK_MATCH))).toBeNull();
    expect(warn).toHaveBeenCalled();
  });

  it('drops results after cancellation', async () => {
    const onSettled = vi.fn();
    await loadLibraryMatches([AUDIOBOOK_MATCH], {
      fetchItem: async () => AUDIO_ENTRY,
      isCancelled: () => true,
      onSettled,
    });
    expect(onSettled).not.toHaveBeenCalled();
  });
});

describe('detail modals', () => {
  function html(node: JSX.Element): string {
    return renderToStaticMarkup(
      createElement(FeaturesProvider, { available: ALL_FEATURES, children: node }),
    );
  }

  it('BookDetailModal shows the Formats panel and no cross-format badge', () => {
    const out = html(
      createElement(BookDetailModal, {
        book: { ...BOOK, libraryMatches: [AUDIOBOOK_MATCH], hasAudiobook: true },
        onClose: vi.fn(),
      }),
    );
    expect(out).toContain('aria-label="Formats"');
    expect(out).toContain('data-library-format="ebook"');
    expect(out).toContain('aria-label="Loading Audiobook"');
    expect(out).not.toContain('In Audiobook Library');
  });

  it('AudiobookDetailModal shows the Formats panel and no cross-format badge', () => {
    const out = html(
      createElement(AudiobookDetailModal, {
        item: { ...AUDIOBOOK, libraryMatches: [EBOOK_MATCH], hasEbook: true },
        onClose: vi.fn(),
      }),
    );
    expect(out).toContain('data-library-format="audiobook"');
    expect(out).toContain('aria-label="Loading Ebook"');
    expect(out).not.toContain('In Ebook Library');
  });

  it('shows the request button inside the panel when the other format is absent', () => {
    const out = html(
      createElement(BookDetailModal, { book: { ...BOOK, hasAudiobook: false }, onClose: vi.fn(), csrfToken: 'c' }),
    );
    expect(out).toContain('Request Audiobook');
  });
});
