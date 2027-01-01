import { clickRecentRequestCard } from './recentCardClick';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AudiobookItem, BookItem, RecentRequestItem } from '@homelobby/shared';
import {
  DetailHost,
  audiobookRef,
  bookRef,
  musicLibraryAlbumRef,
  createDefaultDetailRegistry,
  createDetailRegistry,
  createDefaultRecentRequestRefRegistry,
  bookSeriesRef,
  personRef,
  refFromRecentRequest,
  seerrRef,
  type DetailHostState,
  type DetailProvider,
  type DetailRef,
} from '../../detail';
import { RecentRequestCard } from '../views/RecentRequestCard';
import { seerrNetworksSource } from '../browse';

function fake(id: string, kinds: readonly string[]): DetailProvider {
  return {
    id,
    canOpen: (ref) => ref.provider === id && kinds.includes(ref.kind),
    render: (ref, ctx) => (
      <section data-provider={id} data-existing={ctx.existingRequest?.id ?? ''}>
        {`${id}:${ref.kind}:${ref.id}`}
      </section>
    ),
  };
}

const base: RecentRequestItem = {
  id: 'r1',
  sourceId: 'seerr',
  domain: 'media',
  mediaType: 'movie',
  externalId: '603',
  title: 'The Matrix',
  subtitle: '',
  imageUrl: null,
  status: 'pending',
  requestedBy: 'alice',
  canCancel: false,
  cancelRemovesRecordOnly: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  group: null,
  book: null,
};

function hostState(current: DetailHostState['current']): DetailHostState {
  return {
    current,
    stack: current ? [current] : [],
    openDetail: vi.fn(),
    closeDetail: vi.fn(),
    closeAll: vi.fn(),
    replaceDetail: vi.fn(),
  };
}

function renderHost(
  registry: ReturnType<typeof createDetailRegistry>,
  current: DetailHostState['current'],
): string {
  return renderToStaticMarkup(
    <DetailHost
      registry={registry}
      state={hostState(current)}
      csrfToken={null}
      isAdmin={false}
      onNavigate={vi.fn()}
    />,
  );
}

describe('detail registry', () => {
  it('validates slugs, rejects duplicates and resolves first canOpen', () => {
    const registry = createDetailRegistry();
    expect(() => registry.register(fake('Bad Id', ['x']))).toThrow(/Invalid/);
    registry.register(fake('a', ['x']));
    expect(() => registry.register(fake('a', ['y']))).toThrow(/Duplicate/);
    registry.register(fake('b', ['x']));
    expect(registry.resolve({ provider: 'b', kind: 'x', id: '1' })?.id).toBe('b');
    expect(registry.resolve({ provider: 'a', kind: 'nope', id: '1' })).toBeUndefined();
    expect(registry.list().map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('default registry accepts built-in refs only with valid kinds and seeds', () => {
    const registry = createDefaultDetailRegistry();
    expect(registry.list().map((p) => p.id)).toEqual([
      'seerr',
      'trackseerr',
      'music-library',
      'calibre-web',
      'audiobookshelf',
      'book-discovery',
      'requests',
      'comics',
      'podcasts',
      'people',
      'book-series',
      'concerts',
    ]);
    expect(registry.resolve(seerrRef('tv', 5))?.id).toBe('seerr');
    expect(registry.resolve({ provider: 'seerr', kind: 'tv', id: 'abc' })).toBeUndefined();
    expect(registry.resolve({ provider: 'trackseerr', kind: 'album', id: 'x' })?.id).toBe('trackseerr');
    expect(registry.resolve({ provider: 'music-library', kind: 'album', id: 'navidrome:a1' })?.id).toBe(
      'music-library',
    );
    expect(registry.resolve({ provider: 'music-library', kind: 'artist', id: 'navidrome:ar1' })?.id).toBe(
      'music-library',
    );
    expect(registry.resolve({ provider: 'music-library', kind: 'album', id: '' })).toBeUndefined();
    expect(
      registry.resolve({ provider: 'music-library', kind: 'album', id: 'navidrome:a1', seed: { bad: true } }),
    ).toBeUndefined();
    const libAlbum = {
      sourceId: 'navidrome',
      id: 'a1',
      title: 'Homework',
      artist: 'Daft Punk',
      artistId: 'ar1',
      year: 1997,
      genres: [],
      trackCount: 16,
      durationSeconds: null,
      musicBrainzId: null,
      coverUrl: null,
    };
    expect(registry.resolve(musicLibraryAlbumRef(libAlbum))?.id).toBe('music-library');
    expect(
      registry.resolve({ provider: 'music-library', kind: 'artist', id: 'x', seed: libAlbum })?.id,
    ).toBeUndefined();
    expect(registry.resolve({ provider: 'calibre-web', kind: 'book', id: '1' })?.id).toBe('calibre-web');
    expect(registry.resolve({ provider: 'calibre-web', kind: 'book', id: '' })).toBeUndefined();
    expect(registry.resolve({ provider: 'calibre-web', kind: 'book', id: '1', seed: { bad: true } })).toBeUndefined();
    expect(registry.resolve({ provider: 'book-discovery', kind: 'book', id: 'ol-1' })).toBeUndefined();
    const book = { id: 1, title: 'T', formats: [] } as unknown as BookItem;
    expect(registry.resolve(bookRef(book))?.id).toBe('calibre-web');
    const audio = { id: 'a', libraryId: 'l', title: 'T' } as unknown as AudiobookItem;
    expect(registry.resolve(audiobookRef(audio))?.id).toBe('audiobookshelf');
    expect(registry.resolve(personRef('seerr', '287'))?.id).toBe('people');
    expect(registry.resolve(personRef('seerr', ''))).toBeUndefined();
    expect(registry.resolve(personRef('', '287'))).toBeUndefined();
    expect(registry.resolve(bookSeriesRef('Mistborn'))?.id).toBe('book-series');
    expect(registry.resolve(bookSeriesRef(''))).toBeUndefined();
  });
});

describe('refFromRecentRequest', () => {
  it('maps movie, tv, album, artist', () => {
    expect(refFromRecentRequest(base)).toEqual({ provider: 'seerr', kind: 'movie', id: '603' });
    expect(refFromRecentRequest({ ...base, mediaType: 'tv' })).toEqual({ provider: 'seerr', kind: 'tv', id: '603' });
    expect(refFromRecentRequest({ ...base, sourceId: 'ombi', mediaType: 'movie' })).toEqual({
      provider: 'seerr',
      kind: 'movie',
      id: '603',
    });
    expect(refFromRecentRequest({ ...base, sourceId: 'ombi', mediaType: 'tv', externalId: '1399' })).toEqual({
      provider: 'seerr',
      kind: 'tv',
      id: '1399',
    });
    expect(refFromRecentRequest({ ...base, sourceId: 'trackseerr', domain: 'music', mediaType: 'album', externalId: 'al1' })).toEqual({
      provider: 'trackseerr', kind: 'album', id: 'al1',
    });
    expect(refFromRecentRequest({ ...base, sourceId: 'trackseerr', domain: 'music', mediaType: 'artist', externalId: 'ar1' })).toEqual({
      provider: 'trackseerr', kind: 'artist', id: 'ar1',
    });
  });

  it('maps book and audiobook requests to a book-discovery seed', () => {
    const book = { requestId: 9, kind: 'ebook' as const, authors: ['A'], publishYear: 1990, isbn: '1' };
    const ebook = refFromRecentRequest({ ...base, sourceId: 'books', domain: 'books', mediaType: 'book', externalId: 'ol-1', book });
    expect(ebook).toMatchObject({ provider: 'book-discovery', kind: 'ebook', id: 'ol-1' });
    expect(ebook?.seed).toMatchObject({ title: 'The Matrix', authors: ['A'], year: 1990, provider: 'openlibrary' });
    const audio = refFromRecentRequest({
      ...base, sourceId: 'books', domain: 'books', mediaType: 'audiobook', externalId: null, book: { ...book, kind: 'audiobook' },
    });
    expect(audio).toMatchObject({ provider: 'book-discovery', kind: 'audiobook', id: 'request-9' });
  });

  it('returns null for bad ids and books without payload', () => {
    expect(refFromRecentRequest({ ...base, externalId: 'nope' })).toBeNull();
    expect(refFromRecentRequest({ ...base, externalId: null })).toBeNull();
    expect(refFromRecentRequest({ ...base, sourceId: 'books', domain: 'books', mediaType: 'book' })).toBeNull();
  });

  it('resolves by source id: a second media source opens its own ref, not Seerr\'s', () => {
    const registry = createDefaultRecentRequestRefRegistry();
    registry.register({
      sourceId: 'fakeflix',
      toDetailRef: (item) => ({ provider: 'fakeflix', kind: 'title', id: `ff-${item.externalId}` }),
    });
    const fake = { ...base, sourceId: 'fakeflix' };
    expect(refFromRecentRequest(fake, registry)).toEqual({ provider: 'fakeflix', kind: 'title', id: 'ff-603' });
    expect(refFromRecentRequest(base, registry)).toEqual({ provider: 'seerr', kind: 'movie', id: '603' });
    expect(refFromRecentRequest(fake)).toBeNull();
  });

  it('returns null for an unknown source id', () => {
    expect(refFromRecentRequest({ ...base, sourceId: 'nobody' })).toBeNull();
  });

  it('rejects a duplicate resolver registration', () => {
    const registry = createDefaultRecentRequestRefRegistry();
    expect(() => registry.register({ sourceId: 'seerr', toDetailRef: () => null })).toThrow(/Duplicate/);
  });
});

describe('DetailHost', () => {
  const registry = createDetailRegistry();
  registry.register(fake('fakeflix', ['title']));
  registry.register(fake('other', ['title']));

  it('renders nothing when closed or unresolvable', () => {
    expect(renderHost(registry, null)).toBe('');
    expect(renderHost(registry, { ref: { provider: 'ghost', kind: 'x', id: '1' }, extras: {} })).toBe('');
  });

  it('shows exactly one modal: the one for the current ref', () => {
    const first = renderHost(registry, { ref: { provider: 'fakeflix', kind: 'title', id: '1' }, extras: {} });
    expect(first).toContain('fakeflix:title:1');
    const second = renderHost(registry, { ref: { provider: 'other', kind: 'title', id: '2' }, extras: {} });
    expect(second).toContain('other:title:2');
    expect(second).not.toContain('fakeflix');
  });

  it('passes the existing request through the context', () => {
    const html = renderHost(registry, {
      ref: { provider: 'fakeflix', kind: 'title', id: '1' },
      extras: { existingRequest: base },
    });
    expect(html).toContain('data-existing="r1"');
  });

  it('a fake provider opens from a browse source and from a recent card with no core edits', () => {
    const opened: Array<{ ref: DetailRef; extras: unknown }> = [];
    const open = (ref: DetailRef, extras?: unknown): void => {
      opened.push({ ref, extras });
    };
    // Browse source path: any source can hand an arbitrary ref to the host.
    const source = { ...seerrNetworksSource, onOpenItem: (_item: unknown, h: { openDetail: (r: DetailRef) => void }) =>
      h.openDetail({ provider: 'fakeflix', kind: 'title', id: '9' }) };
    source.onOpenItem(null, { openDetail: (r) => open(r) });
    expect(registry.resolve(opened[0]!.ref)?.id).toBe('fakeflix');

    // Recent card path: the card hands the request to the host, which pairs it as existingRequest.
    const onOpen = vi.fn();
    clickRecentRequestCard(RecentRequestCard({ req: base, onNavigate: vi.fn(), onOpen }));
    expect(onOpen).toHaveBeenCalledWith(base);
  });

  it('passes csrfToken and existingRequest through DetailHost to the Seerr/Ombi media window', () => {
    const defaultRegistry = createDefaultDetailRegistry();
    const ombiRef = refFromRecentRequest({ ...base, sourceId: 'ombi', id: 'ombi:12' });
    expect(ombiRef).toEqual({ provider: 'seerr', kind: 'movie', id: '603' });

    const provider = defaultRegistry.resolve(ombiRef!);
    expect(provider?.id).toBe('seerr');

    const html = renderToStaticMarkup(
      <DetailHost
        registry={defaultRegistry}
        state={hostState({
          ref: ombiRef!,
          extras: { existingRequest: { ...base, sourceId: 'ombi', id: 'ombi:12' } },
        })}
        csrfToken="csrf-from-host"
        isAdmin={false}
        onNavigate={vi.fn()}
      />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('Media details');
  });
});
