// @vitest-environment happy-dom
import { useRef, useState } from 'react';
import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { BookItem, BookSearchResult, SeerrMediaItem } from '@homelobby/shared';
import { TitleActionsProvider } from '../../../actions';
import {
  DetailHost,
  createDefaultDetailRegistry,
  useDetailHost,
  type DetailRef,
} from '../../../detail';
import { FeaturesProvider } from '../../../features';
import type { LibraryFormatsLookup } from '../../../hooks/useLibraryFormats';
import { createDefaultSearchRegistry, type SearchProviderDeps } from '../../../search';
import { renderWithProviders } from '../../../test/dom';
import { UnifiedSearchPanel, type SearchDomainFilter } from '..';

const AVAILABLE_FEATURES: ReadonlySet<string> = new Set(['movies_tv', 'books']);

const EMPTY_FORMATS: LibraryFormatsLookup = {
  has: () => false,
  isPending: () => false,
  ensure: () => undefined,
};

const MOVIE_ITEM: SeerrMediaItem = {
  id: 49051,
  mediaType: 'movie',
  title: 'The Hobbit: An Unexpected Journey',
  overview: 'Bilbo leaves the Shire.',
  releaseDate: '2012-12-14',
  posterUrl: null,
  voteAverage: 7.4,
  status: 'unknown',
};

const LIBRARY_BOOK: BookItem = {
  id: 3,
  title: 'The Hobbit',
  authors: ['J. R. R. Tolkien'],
  published: '1937-09-21',
  summary: 'There and back again.',
  categories: ['Fantasy'],
  hasCover: false,
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
};

const REQUESTABLE_BOOK: BookSearchResult = {
  externalId: 'ol-hobbit',
  title: 'The Annotated Hobbit',
  authors: ['J. R. R. Tolkien'],
  publishYear: 1988,
  isbn: '9780618134700',
  coverUrl: null,
  provider: 'openlibrary',
  description: 'With notes.',
  rating: '4.5',
  seriesName: null,
  seriesPosition: null,
  sourceUrl: null,
};

function makeStubDeps(): SearchProviderDeps {
  return {
    searchPeopleFn: async () => ({ people: [], sources: [] }),
    fetchMediaDiscoverFn: async () => ({
      configured: true,
      feed: 'trending',
      query: 'hobbit',
      page: 1,
      totalPages: 1,
      results: [MOVIE_ITEM],
    }),
    fetchBooksFn: async () => ({
      configured: true,
      feed: 'all',
      query: 'hobbit',
      books: [LIBRARY_BOOK],
      hasMore: false,
      nextOffset: null,
    }),
    searchRequestableBooksFn: async () => ({
      query: 'hobbit',
      source: 'openlibrary',
      results: [REQUESTABLE_BOOK],
    }),
  };
}

interface HarnessProps {
  readonly onOpen: (ref: DetailRef) => void;
  readonly onChangeDomain: (filter: SearchDomainFilter) => void;
  readonly preferredDomain?: string;
  readonly preferLibrary?: boolean;
}

function PanelHarness({
  onOpen,
  onChangeDomain,
  preferredDomain,
  preferLibrary,
}: HarnessProps): JSX.Element {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const registry = useRef(createDefaultSearchRegistry(makeStubDeps())).current;
  const detailRegistry = useRef(createDefaultDetailRegistry()).current;
  const detailHost = useDetailHost();
  const [domainFilter, setDomainFilter] = useState<SearchDomainFilter>('all');

  return (
    <FeaturesProvider available={AVAILABLE_FEATURES}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={vi.fn()}
        openDetail={detailHost.openDetail}
        initialQuotas={[]}
        skipFetch
      >
        <div ref={scrollContainerRef}>
          <UnifiedSearchPanel
            query="hobbit"
            available={AVAILABLE_FEATURES}
            enabled
            domainFilter={domainFilter}
            onChangeDomainFilter={(next) => {
              onChangeDomain(next);
              setDomainFilter(next);
            }}
            onClearSearch={vi.fn()}
            scrollContainerRef={scrollContainerRef}
            canRequest
            openDetail={(ref, extras) => {
              onOpen(ref);
              detailHost.openDetail(ref, extras);
            }}
            registry={registry}
            libraryFormats={EMPTY_FORMATS}
            {...(preferredDomain !== undefined ? { preferredDomain } : {})}
            {...(preferLibrary !== undefined ? { preferLibrary } : {})}
          />
        </div>
        <DetailHost
          registry={detailRegistry}
          state={detailHost}
          csrfToken="csrf-1"
          isAdmin={false}
          onNavigate={vi.fn()}
        />
      </TitleActionsProvider>
    </FeaturesProvider>
  );
}

function renderPanel(preferredDomain?: string, preferLibrary?: boolean) {
  const onOpen = vi.fn<(ref: DetailRef) => void>();
  const onChangeDomain = vi.fn<(filter: SearchDomainFilter) => void>();
  const rendered = renderWithProviders(
    <PanelHarness
      onOpen={onOpen}
      onChangeDomain={onChangeDomain}
      {...(preferredDomain !== undefined ? { preferredDomain } : {})}
      {...(preferLibrary !== undefined ? { preferLibrary } : {})}
    />,
  );
  return { ...rendered, onOpen, onChangeDomain };
}

describe('UnifiedSearchPanel', () => {
  it('shows library and requestable book rows for one query', async () => {
    renderPanel();

    expect(await screen.findByRole('button', { name: 'The Hobbit' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'The Annotated Hobbit' })).toBeTruthy();
  });

  it('clicking a requestable book opens the book window', async () => {
    const { user, onOpen } = renderPanel();

    await user.click(await screen.findByRole('button', { name: 'The Annotated Hobbit' }));

    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ provider: 'book-discovery' }));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByRole('heading', { level: 3, name: 'The Annotated Hobbit' }),
    ).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Request eBook' })).toBeTruthy();
  });

  it('clicking a library book opens its window', async () => {
    const { user } = renderPanel();

    await user.click(await screen.findByRole('button', { name: 'The Hobbit' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { level: 3, name: 'The Hobbit' })).toBeTruthy();
  });

  it('a preferred domain leads the rows and hides nothing', async () => {
    renderPanel('books');
    const movie = await screen.findByRole('button', {
      name: 'The Hobbit: An Unexpected Journey',
    });
    const book = screen.getByRole('button', { name: 'The Hobbit' });

    expect(book.compareDocumentPosition(movie) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('button', { name: /^All \(/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('domain chip narrows results', async () => {
    const { user, onChangeDomain } = renderPanel();
    const movieName = 'The Hobbit: An Unexpected Journey';
    expect(await screen.findByRole('button', { name: movieName })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /^Books \(/ }));

    expect(onChangeDomain).toHaveBeenCalledWith('books');
    expect(screen.queryByRole('button', { name: movieName })).toBeNull();
    expect(screen.getByRole('button', { name: 'The Hobbit' })).toBeTruthy();
  });

  it('orders library, then the rest of the type, then everything else, and chips still narrow', async () => {
    const movieName = 'The Hobbit: An Unexpected Journey';
    const { user } = renderPanel('books', true);
    const movie = await screen.findByRole('button', { name: movieName });
    const owned = screen.getByRole('button', { name: 'The Hobbit' });
    const requestable = screen.getByRole('button', { name: 'The Annotated Hobbit' });
    const follows = (a: Element, b: Element): number =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING;

    expect(follows(owned, requestable)).toBeTruthy();
    expect(follows(requestable, movie)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /^Books \(/ }));

    expect(screen.queryByRole('button', { name: movieName })).toBeNull();
    expect(screen.getByRole('button', { name: 'The Hobbit' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'The Annotated Hobbit' })).toBeTruthy();
  });
});
