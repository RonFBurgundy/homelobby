import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudiobookItem, BookItem, LibraryFormatItem, LibraryFormatsResponse } from '@homelobby/shared';
import { AudiobookDetailModal, BookDetailModal } from '../../components/media';
import { fetchLibraryFormats } from '../../services/libraryIndexApi';
import {
  AUDIOBOOK_FORMAT,
  EBOOK_FORMAT,
  LibraryFormatsStore,
  createLibraryFormatsLookup,
} from '../useLibraryFormats';

function response(results: Record<string, string[]>): LibraryFormatsResponse {
  return {
    results,
    itemResults: [],
    itemMatches: [],
    indexedAt: { ebook: '2026-12-01T00:00:00Z', audiobook: '2026-12-01T00:00:00Z' },
  };
}

const book: BookItem = {
  id: 42,
  title: 'Dungeon Crawler Carl',
  authors: ['Matt Dinniman'],
  published: '2020-01-01',
  summary: 'A dungeon.',
  categories: ['LitRPG'],
  hasCover: false,
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
};

const audiobook: AudiobookItem = {
  id: 'ab-42',
  libraryId: 'lib-1',
  title: 'Project Hail Mary',
  subtitle: null,
  authors: ['Andy Weir'],
  narrators: ['Ray Porter'],
  seriesName: null,
  publishedYear: '2021',
  description: 'A lone astronaut must save Earth.',
  genres: ['Sci-Fi'],
  durationSeconds: 58200,
  numChapters: 30,
  addedAt: '2026-01-10T00:00:00.000Z',
  coverUrl: '/api/audiobooks/ab-42/cover',
  downloadUrl: '/api/audiobooks/ab-42/download',
};

describe('LibraryFormatsStore', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('debounces and sends each normalised title once in a single batch', async () => {
    const fetcher = vi.fn(async (items: readonly LibraryFormatItem[]) =>
      response(Object.fromEntries(items.map((i) => [i.title, [AUDIOBOOK_FORMAT]]))),
    );
    const store = new LibraryFormatsStore(fetcher, 150);
    store.request(['Dungeon Crawler Carl']);
    store.request(['dungeon crawler carl', 'Project Hail Mary']);
    expect(fetcher).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(149);
    expect(fetcher).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]?.[0]).toEqual([
      { title: 'Dungeon Crawler Carl' },
      { title: 'Project Hail Mary' },
    ]);

    store.request(['Dungeon Crawler Carl']);
    await vi.advanceTimersByTimeAsync(500);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('splits more than 200 titles into chunks of at most 200', async () => {
    const fetcher = vi.fn(async (items: readonly LibraryFormatItem[]) =>
      response(Object.fromEntries(items.map((i) => [i.title, []]))),
    );
    const store = new LibraryFormatsStore(fetcher, 150);
    store.request(Array.from({ length: 450 }, (_, i) => `Title number ${i}`));
    await vi.advanceTimersByTimeAsync(150);
    const sizes = fetcher.mock.calls.map((call) => call[0].length).sort((a, b) => b - a);
    expect(sizes).toEqual([200, 200, 50]);
  });

  it('notifies subscribers and exposes server formats once resolved', async () => {
    const store = new LibraryFormatsStore(
      async () => response({ 'Dungeon Crawler Carl': [AUDIOBOOK_FORMAT] }),
      150,
    );
    const listener = vi.fn();
    store.subscribe(listener);
    const lookup = (): ReturnType<typeof createLibraryFormatsLookup> =>
      createLibraryFormatsLookup(store, {});
    store.request(['Dungeon Crawler Carl']);
    expect(lookup().isPending('Dungeon Crawler Carl', AUDIOBOOK_FORMAT)).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(150);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(lookup().has('Dungeon Crawler Carl', AUDIOBOOK_FORMAT)).toBe(true);
    expect(lookup().has('Dungeon Crawler Carl', EBOOK_FORMAT)).toBe(false);
    expect(lookup().isPending('Dungeon Crawler Carl', AUDIOBOOK_FORMAT)).toBe(false);
  });

  it('keys the cache by title and author and sends authors to the server', async () => {
    const fetcher = vi.fn(async (items: readonly LibraryFormatItem[]) => ({
      ...response({}),
      itemResults: items.map((i) => (i.authors?.[0] === 'Matt Dinniman' ? [AUDIOBOOK_FORMAT] : [])),
    }));
    const store = new LibraryFormatsStore(fetcher, 150);
    store.request([
      { title: 'Shared Title', authors: ['Matt Dinniman'] },
      { title: 'Shared Title', authors: ['Someone Else'] },
    ]);
    await vi.advanceTimersByTimeAsync(150);
    expect(fetcher.mock.calls[0]?.[0]).toEqual([
      { title: 'Shared Title', authors: ['Matt Dinniman'] },
      { title: 'Shared Title', authors: ['Someone Else'] },
    ]);
    const lookup = createLibraryFormatsLookup(store, {});
    expect(lookup.has('Shared Title', AUDIOBOOK_FORMAT, ['Dinniman, Matt'])).toBe(true);
    expect(lookup.has('Shared Title', AUDIOBOOK_FORMAT, ['Someone Else'])).toBe(false);
  });

  it('logs a failed lookup, falls back to local titles, and retries on a later request', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetcher = vi
      .fn<(items: readonly LibraryFormatItem[]) => Promise<LibraryFormatsResponse>>()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(response({ 'Local Book': [AUDIOBOOK_FORMAT] }));
    const store = new LibraryFormatsStore(fetcher, 150);
    store.request(['Local Book']);
    await vi.advanceTimersByTimeAsync(150);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('[library-formats]'),
      expect.objectContaining({ titleCount: 1, error: 'boom' }),
    );
    const lookup = createLibraryFormatsLookup(store, { [EBOOK_FORMAT]: ['Local Book'] });
    expect(lookup.has('Local Book', EBOOK_FORMAT)).toBe(true);
    expect(lookup.has('Local Book', AUDIOBOOK_FORMAT)).toBe(false);
    expect(lookup.isPending('Local Book', AUDIOBOOK_FORMAT)).toBe(false);

    store.request(['Local Book']);
    await vi.advanceTimersByTimeAsync(150);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(createLibraryFormatsLookup(store, {}).has('Local Book', AUDIOBOOK_FORMAT)).toBe(true);
  });

  it('registers a fake second format end to end without core changes', async () => {
    const store = new LibraryFormatsStore(
      async () => response({ 'Saga Vol 1': ['comic'] }),
      150,
    );
    store.request(['Saga Vol 1']);
    await vi.advanceTimersByTimeAsync(150);
    const lookup = createLibraryFormatsLookup(store, {});
    expect(lookup.has('Saga Vol 1', 'comic')).toBe(true);
    expect(lookup.has('Saga Vol 1', EBOOK_FORMAT)).toBe(false);
  });
});

describe('cross-format status without the other library loading', () => {
  it('shows an audiobook-owned badge on an ebook card with no audiobook library loaded', async () => {
    vi.useFakeTimers();
    const store = new LibraryFormatsStore(
      async () => response({ [book.title]: [AUDIOBOOK_FORMAT] }),
      150,
    );
    store.request([book.title]);
    const render = (): string => {
      const lookup = createLibraryFormatsLookup(store, { [EBOOK_FORMAT]: [book.title] });
      return renderToStaticMarkup(
        <BookDetailModal
          book={book}
          onClose={vi.fn()}
          csrfToken="csrf-1"
          hasAudiobook={lookup.has(book.title, AUDIOBOOK_FORMAT)}
          audiobookLookupPending={lookup.isPending(book.title, AUDIOBOOK_FORMAT)}
        />,
      );
    };
    const pending = render();
    expect(pending).not.toContain('Request Audiobook');
    expect(pending).not.toContain('In Audiobook Library');

    await vi.advanceTimersByTimeAsync(150);
    const resolved = render();
    expect(resolved).not.toContain('In Audiobook Library');
    expect(resolved).not.toContain('Request Audiobook');
    vi.useRealTimers();
  });

  it('offers the request once the lookup resolves with no match, and hides it while pending', async () => {
    vi.useFakeTimers();
    const store = new LibraryFormatsStore(async () => response({ [audiobook.title]: [] }), 150);
    store.request([audiobook.title]);
    const render = (): string => {
      const lookup = createLibraryFormatsLookup(store, {});
      return renderToStaticMarkup(
        <AudiobookDetailModal
          item={audiobook}
          onClose={vi.fn()}
          csrfToken="csrf-1"
          hasEbook={lookup.has(audiobook.title, EBOOK_FORMAT)}
          ebookLookupPending={lookup.isPending(audiobook.title, EBOOK_FORMAT)}
        />,
      );
    };
    expect(render()).not.toContain('Request Ebook');
    await vi.advanceTimersByTimeAsync(150);
    expect(render()).toMatch(/Request E-?book/i);
    vi.useRealTimers();
  });
});

describe('opening a detail for a title that is in no row', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not treat a never-requested title as pending', () => {
    const store = new LibraryFormatsStore(async () => response({}), 150);
    const lookup = createLibraryFormatsLookup(store, {});
    expect(lookup.isPending('Unlisted Book', AUDIOBOOK_FORMAT)).toBe(false);
    expect(lookup.has('Unlisted Book', AUDIOBOOK_FORMAT)).toBe(false);
  });

  it('ensure() queues the lookup, hides the button while pending, and shows it after a no-match', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(async () => response({ [book.title]: [] }));
    const store = new LibraryFormatsStore(fetcher, 150);
    const listener = vi.fn();
    store.subscribe(listener);
    const lookup = createLibraryFormatsLookup(store, {});
    const render = (): string => {
      const current = createLibraryFormatsLookup(store, {});
      return renderToStaticMarkup(
        <BookDetailModal
          book={book}
          onClose={vi.fn()}
          csrfToken="csrf-1"
          hasAudiobook={current.has(book.title, AUDIOBOOK_FORMAT)}
          audiobookLookupPending={current.isPending(book.title, AUDIOBOOK_FORMAT)}
        />,
      );
    };
    lookup.ensure(book.title);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(lookup.isPending(book.title, AUDIOBOOK_FORMAT)).toBe(true);
    expect(render()).not.toContain('Request Audiobook');

    await vi.advanceTimersByTimeAsync(150);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(lookup.isPending(book.title, AUDIOBOOK_FORMAT)).toBe(false);
    expect(render()).toContain('Request Audiobook');
    expect(render()).not.toContain('In Audiobook Library');
  });
});

describe('fetchLibraryFormats', () => {
  it('POSTs titles without a CSRF header and parses the response', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(JSON.stringify(response({ A: ['ebook'] })), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    const result = await fetchLibraryFormats([{ title: 'A' }], fetchImpl as unknown as typeof fetch);
    expect(result.results).toEqual({ A: ['ebook'] });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/library/formats');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ items: [{ title: 'A' }] });
    expect(JSON.stringify(init.headers)).not.toContain('CSRF');
  });
});
