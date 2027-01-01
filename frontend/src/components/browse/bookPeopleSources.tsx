import type {
  AudiobookItem,
  BookItem,
  BookRequestKind,
  BookSearchResult,
} from '@homelobby/shared';
import { audiobookRef, bookRef, discoverBookRef } from '../../detail/refs';
import type { DetailRef } from '../../detail/types';
import { bookSearchResultToDiscoverItem } from '../../search/providers';
import { fetchAudiobooks, fetchBooks, searchRequestableBooks } from '../../services/api';
import { AudiobookCoverCard, BookCoverCard, RequestableBookCard } from '../media';
import { parseAudiobookSeriesPosition } from '../media/AudiobookDetailModal';
import { StatusChip } from '../ui';
import { decodeNameEntity } from './nameEntity';
import type { BrowseCollectionSource, BrowseHost, BrowsePageResult } from './types';

export type BookPeopleItem =
  | { readonly kind: 'ebook'; readonly book: BookItem }
  | { readonly kind: 'audiobook'; readonly item: AudiobookItem }
  | { readonly kind: 'request'; readonly book: BookSearchResult };

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[’‘]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function authorForms(name: string): readonly string[] {
  const base = normalizeText(name);
  if (!base) {
    return [];
  }
  const commaIdx = base.indexOf(',');
  if (commaIdx > 0 && base.indexOf(',', commaIdx + 1) === -1) {
    const last = base.slice(0, commaIdx).trim();
    const first = base.slice(commaIdx + 1).trim();
    if (first && last) {
      return [base, `${first} ${last}`];
    }
  }
  return [base];
}

function authorsMatch(a: string, b: string): boolean {
  const formsA = authorForms(a);
  const formsB = authorForms(b);
  return formsA.some((entry) => formsB.includes(entry));
}

function splitAuthorParts(authors: readonly string[]): readonly string[] {
  return authors.flatMap((author) =>
    author
      .split(';')
      .map((part) => part.trim())
      .filter((part) => part.length > 0),
  );
}

function matchesAnyAuthor(authors: readonly string[], targetName: string): boolean {
  return splitAuthorParts(authors).some((author) => authorsMatch(author, targetName));
}

function authorsOverlap(a: readonly string[], b: readonly string[]): boolean {
  const partsA = splitAuthorParts(a);
  const partsB = splitAuthorParts(b);
  if (partsA.length === 0 && partsB.length === 0) {
    return true;
  }
  return partsA.some((left) => partsB.some((right) => authorsMatch(left, right)));
}

function stripSeriesSequence(seriesName: string): string {
  return seriesName.replace(/\s+#[\d.]+$/, '').trim();
}

function seriesMatches(candidate: string | null | undefined, targetName: string): boolean {
  if (!candidate) {
    return false;
  }
  const normalizedCandidate = normalizeText(stripSeriesSequence(candidate));
  const normalizedTarget = normalizeText(stripSeriesSequence(targetName));
  return normalizedCandidate.length > 0 && normalizedCandidate === normalizedTarget;
}

function inferRequestKind(book: BookSearchResult): BookRequestKind {
  return (book.provider ?? '').toLowerCase().includes('audiobook') ? 'audiobook' : 'ebook';
}

function itemTitle(entry: BookPeopleItem): string {
  return entry.kind === 'audiobook' ? entry.item.title : entry.book.title;
}

function itemSeriesPosition(entry: BookPeopleItem): number | null {
  if (entry.kind === 'audiobook') {
    return parseAudiobookSeriesPosition(entry.item.seriesName);
  }
  const pos = entry.book.seriesPosition;
  return typeof pos === 'number' && Number.isFinite(pos) ? pos : null;
}

const KIND_ORDER: Record<BookPeopleItem['kind'], number> = {
  ebook: 0,
  audiobook: 1,
  request: 2,
};

function compareSeriesItems(a: BookPeopleItem, b: BookPeopleItem): number {
  const posA = itemSeriesPosition(a);
  const posB = itemSeriesPosition(b);
  if (posA !== null && posB !== null && posA !== posB) {
    return posA - posB;
  }
  if (posA !== null && posB === null) {
    return -1;
  }
  if (posA === null && posB !== null) {
    return 1;
  }
  const titleCmp = normalizeText(itemTitle(a)).localeCompare(normalizeText(itemTitle(b)));
  if (titleCmp !== 0) {
    return titleCmp;
  }
  return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
}

function isDuplicateOfLibrary(
  req: BookSearchResult,
  ebooks: readonly BookItem[],
  audiobooks: readonly AudiobookItem[],
): boolean {
  const reqTitle = normalizeText(req.title);
  if (!reqTitle) {
    return false;
  }
  for (const book of ebooks) {
    if (normalizeText(book.title) === reqTitle && authorsOverlap(book.authors, req.authors)) {
      return true;
    }
  }
  for (const item of audiobooks) {
    if (normalizeText(item.title) === reqTitle && authorsOverlap(item.authors, req.authors)) {
      return true;
    }
  }
  return false;
}

async function loadPeoplePage(
  mode: 'author' | 'series',
  rawName: string,
  { requireOneSource = false }: { readonly requireOneSource?: boolean } = {},
): Promise<BrowsePageResult<BookPeopleItem>> {
  const name = rawName.trim();
  if (name.length === 0) {
    throw new Error(mode === 'author' ? 'Unknown author' : 'Unknown series');
  }

  const [booksRes, audiobooksRes, searchRes] = await Promise.allSettled([
    fetchBooks({ query: name }),
    fetchAudiobooks({ q: name, limit: 100 }),
    searchRequestableBooks(name),
  ]);

  const failures = [booksRes, audiobooksRes, searchRes].filter(
    (res): res is PromiseRejectedResult => res.status === 'rejected',
  );
  for (const failure of failures) {
    console.warn(`Book ${mode} lookup for "${name}" failed:`, failure.reason);
  }
  if (requireOneSource && failures.length === 3) {
    throw new Error(`Every ${mode} lookup failed`);
  }

  const rawEbooks: readonly BookItem[] =
    booksRes.status === 'fulfilled' && booksRes.value.configured ? booksRes.value.books : [];
  const rawAudiobooks: readonly AudiobookItem[] =
    audiobooksRes.status === 'fulfilled' && audiobooksRes.value.configured
      ? audiobooksRes.value.items
      : [];
  const rawRequestable: readonly BookSearchResult[] =
    searchRes.status === 'fulfilled' && searchRes.value.configured !== false
      ? searchRes.value.results
      : [];

  const matches =
    mode === 'author'
      ? {
          ebooks: rawEbooks.filter((book) => matchesAnyAuthor(book.authors, name)),
          audiobooks: rawAudiobooks.filter((item) => matchesAnyAuthor(item.authors, name)),
          requestable: rawRequestable.filter((book) => matchesAnyAuthor(book.authors, name)),
        }
      : {
          ebooks: rawEbooks.filter((book) => seriesMatches(book.seriesName, name)),
          audiobooks: rawAudiobooks.filter((item) => seriesMatches(item.seriesName, name)),
          requestable: rawRequestable.filter((book) => seriesMatches(book.seriesName, name)),
        };

  const seenRequestIds = new Set<string>();
  const dedupedRequestable = matches.requestable.filter((book) => {
    if (seenRequestIds.has(book.externalId)) {
      return false;
    }
    seenRequestIds.add(book.externalId);
    return !isDuplicateOfLibrary(book, matches.ebooks, matches.audiobooks);
  });

  const combined: BookPeopleItem[] = [
    ...matches.ebooks.map((book): BookPeopleItem => ({ kind: 'ebook', book })),
    ...matches.audiobooks.map((item): BookPeopleItem => ({ kind: 'audiobook', item })),
    ...dedupedRequestable.map((book): BookPeopleItem => ({ kind: 'request', book })),
  ];

  const items = mode === 'series' ? [...combined].sort(compareSeriesItems) : combined;

  return {
    title: name,
    logoUrl: null,
    page: 1,
    totalPages: 1,
    items,
  };
}

/** Every library and requestable title in one series; rejects only when no source answered. */
export async function loadBookSeriesItems(seriesName: string): Promise<readonly BookPeopleItem[]> {
  const page = await loadPeoplePage('series', seriesName, { requireOneSource: true });
  return page.items;
}

export function bookPeopleItemKey(entry: BookPeopleItem): string {
  if (entry.kind === 'ebook') {
    return `ebook-${entry.book.id}`;
  }
  if (entry.kind === 'audiobook') {
    return `audiobook-${entry.item.id}`;
  }
  return `request-${entry.book.externalId}`;
}

export function renderBookPeopleItem(entry: BookPeopleItem, open: () => void): JSX.Element {
  if (entry.kind === 'ebook') {
    return (
      <BookCoverCard
        book={entry.book}
        onOpen={open}
        tag={<StatusChip tone="neutral" label="Ebook" />}
      />
    );
  }
  if (entry.kind === 'audiobook') {
    return <AudiobookCoverCard item={entry.item} onOpen={open} />;
  }
  return (
    <RequestableBookCard
      book={entry.book}
      kind={inferRequestKind(entry.book)}
      tagLabel="Request"
      onOpen={open}
    />
  );
}

export function openBookPeopleItem(
  entry: BookPeopleItem,
  openDetail: (ref: DetailRef) => void,
): void {
  if (entry.kind === 'ebook') {
    openDetail(bookRef(entry.book));
    return;
  }
  if (entry.kind === 'audiobook') {
    openDetail(audiobookRef(entry.item));
    return;
  }
  openDetail(discoverBookRef(bookSearchResultToDiscoverItem(entry.book), inferRequestKind(entry.book)));
}

function onOpenItem(entry: BookPeopleItem, host: BrowseHost): void {
  openBookPeopleItem(entry, host.openDetail);
}

function createBookPeopleSource(
  id: 'book-author' | 'book-series',
  rowTitle: string,
  mode: 'author' | 'series',
): BrowseCollectionSource<BookPeopleItem> {
  return {
    id,
    rowTitle,
    listEntities: async () => [],
    loadPage: (entityId, _page) => loadPeoplePage(mode, decodeNameEntity(entityId) ?? ''),
    itemKey: bookPeopleItemKey,
    renderItem: renderBookPeopleItem,
    onOpenItem,
  };
}

/** Browse page source for all ebooks, audiobooks, and requestable titles by one author. */
export const bookAuthorSource: BrowseCollectionSource<BookPeopleItem> = createBookPeopleSource(
  'book-author',
  'Authors',
  'author',
);

/** Browse page source for all ebooks, audiobooks, and requestable titles in one series. */
export const bookSeriesSource: BrowseCollectionSource<BookPeopleItem> = createBookPeopleSource(
  'book-series',
  'Series',
  'series',
);
