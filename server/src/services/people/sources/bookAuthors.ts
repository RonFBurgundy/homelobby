import type {
  AudiobookItem,
  AuthUser,
  BookDiscoverItem,
  BookItem,
  BookSearchResult,
  PersonCredit,
  PersonFact,
  PersonRow,
} from '@homelobby/shared';
import type { AuthorBook, AuthorInfoClient, AuthorProfile } from '../../../providers/authorInfo.js';
import { authorDisplayName, authorMatchKey, splitAuthors } from '../../../providers/authorNames.js';
import type { BookMetadataProvider } from '../../../providers/types.js';
import type { AudiobookLibrarySource, EbookLibrarySource } from '../../bookLibrary/types.js';
import { isVisible, type FeatureGate } from '../../features/visibility.js';
import type { PeopleLogger, PersonSource, PersonSourceHit, PersonSourcePage } from '../types.js';
import { getAudiobookLibraryIndex } from './audiobookIndex.js';

export const BOOK_AUTHOR_SOURCE_ID = 'book-authors';

/** Below the People service's per-source timeout, so one slow branch cannot fail the whole page. */
const BRANCH_TIMEOUT_MS = 5_000;
const MAX_NAME_LENGTH = 200;
/** The People contract caps ids at 300 characters. */
const MAX_ID_LENGTH = 300;
const MAX_EBOOK_PAGES = 5;
const MAX_REQUEST_CREDITS = 60;

export interface CreateBookAuthorPersonSourceOptions {
  readonly ebooks: () => EbookLibrarySource | undefined;
  readonly audiobooks: () => AudiobookLibrarySource | undefined;
  readonly bookSearch: BookMetadataProvider['search'];
  readonly authorInfo: AuthorInfoClient;
  readonly log: PeopleLogger;
  readonly features?: FeatureGate;
  readonly branchTimeoutMs?: number;
  readonly now?: () => number;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : 'Unknown error';
}

function titleKey(title: string): string {
  return title
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function parseYear(value: string | null): number | null {
  const match = /^\d{4}/.exec(value ?? '');
  return match ? Number(match[0]) : null;
}

function imageUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.startsWith('/api/')) return value;
  return value.startsWith('https://') ? value : null;
}

function matchedAuthors(authors: readonly string[], key: string): boolean {
  return splitAuthors(authors).some((author) => authorMatchKey(author) === key);
}

/** Every word of the query starts a word of the name. */
function nameMatchesQuery(name: string, query: string): boolean {
  const words = authorMatchKey(name).split(' ');
  return authorMatchKey(query)
    .split(' ')
    .every((part) => words.some((word) => word.startsWith(part)));
}

function ebookCredit(book: BookItem): PersonCredit {
  return {
    ref: { provider: 'calibre-web', kind: 'book', id: String(book.id) },
    title: book.title,
    subtitle: book.seriesName ?? null,
    imageUrl: book.hasCover ? `/api/books/${book.id}/cover?size=thumb` : null,
    year: parseYear(book.published),
    mediaType: 'book',
    availability: 'available',
    role: 'author',
    seed: book,
  };
}

function audiobookCredit(item: AudiobookItem): PersonCredit {
  return {
    ref: { provider: 'audiobookshelf', kind: 'audiobook', id: item.id },
    title: item.title,
    subtitle: item.seriesName,
    imageUrl: imageUrl(item.coverUrl),
    year: parseYear(item.publishedYear),
    mediaType: 'audiobook',
    availability: 'available',
    role: 'author',
    seed: item,
  };
}

function requestCredit(item: BookDiscoverItem): PersonCredit {
  return {
    ref: { provider: 'book-discovery', kind: 'book', id: item.id },
    title: item.title,
    subtitle: item.seriesName,
    imageUrl: imageUrl(item.coverUrl),
    year: item.year,
    mediaType: 'book',
    availability: 'requestable',
    role: 'author',
    seed: item,
  };
}

/** Server-side twin of the frontend's `bookSearchResultToDiscoverItem`. */
function searchResultItem(book: BookSearchResult): BookDiscoverItem {
  const rawRating = book.rating?.trim();
  const rating = rawRating ? Number(rawRating) : Number.NaN;
  return {
    id: book.externalId,
    title: book.title,
    authors: book.authors,
    year: book.publishYear,
    coverUrl: book.coverUrl,
    description: book.description ?? null,
    rating: Number.isFinite(rating) ? rating : null,
    isbn: book.isbn,
    seriesName: book.seriesName ?? null,
    seriesPosition: book.seriesPosition ?? null,
    provider: (book.provider ?? '').toLowerCase().includes('hardcover')
      ? 'hardcover'
      : 'openlibrary',
    genres: [],
  };
}

function bibliographyItem(book: AuthorBook, author: string): BookDiscoverItem {
  return {
    id: book.externalId,
    title: book.title,
    authors: [author],
    year: book.year,
    coverUrl: book.coverUrl,
    description: null,
    rating: null,
    isbn: book.isbn,
    seriesName: null,
    seriesPosition: null,
    provider: book.externalId.startsWith('hardcover:') ? 'hardcover' : 'openlibrary',
    genres: [],
  };
}

function profileLinks(profile: AuthorProfile | null): PersonSourcePage['links'] {
  if (!profile?.url) return [];
  const label = profile.url.startsWith('https://hardcover.app/') ? 'Hardcover' : 'Open Library';
  return [{ label, url: profile.url }];
}

/** People adapter for book authors: the local libraries plus Hardcover / Open Library. */
export function createBookAuthorPersonSource(
  options: CreateBookAuthorPersonSourceOptions,
): PersonSource {
  const { authorInfo, bookSearch, log, features } = options;
  const branchTimeoutMs = options.branchTimeoutMs ?? BRANCH_TIMEOUT_MS;
  const now = options.now ?? Date.now;

  /** Runs one upstream branch; a failure or overrun is logged and yields the fallback. */
  async function branch<T>(label: string, fallback: T, run: () => Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('timed out')), branchTimeoutMs);
    });
    try {
      return await Promise.race([run(), deadline]);
    } catch (err) {
      log.warn({ branch: label, err: errorText(err) }, 'Author lookup branch failed');
      return fallback;
    } finally {
      clearTimeout(timer);
    }
  }

  function ebookSource(viewer: AuthUser): EbookLibrarySource | undefined {
    return isVisible(features, ['books'], viewer) ? options.ebooks() : undefined;
  }

  function audiobookSource(viewer: AuthUser): AudiobookLibrarySource | undefined {
    return isVisible(features, ['audiobooks'], viewer) ? options.audiobooks() : undefined;
  }

  async function searchEbooks(viewer: AuthUser, query: string): Promise<BookItem[]> {
    const source = ebookSource(viewer);
    if (!source) return [];
    const books: BookItem[] = [];
    let offset = 0;
    for (let page = 0; page < MAX_EBOOK_PAGES; page += 1) {
      const res = await source.listBooks({ feed: 'all', query, ...(offset > 0 ? { offset } : {}) });
      books.push(...res.books);
      if (res.nextOffset === null || res.nextOffset <= offset) break;
      offset = res.nextOffset;
    }
    return books;
  }

  /** The whole library, shared by every author page for a few minutes. */
  function allAudiobooks(source: AudiobookLibrarySource): Promise<AudiobookItem[]> {
    return getAudiobookLibraryIndex(source, {
      now,
      onError: (err) => {
        log.warn({ err: errorText(err) }, 'Failed to list audiobooks for author pages');
      },
    });
  }

  async function searchAudiobooks(viewer: AuthUser, q: string): Promise<AudiobookItem[]> {
    const source = audiobookSource(viewer);
    if (!source) return [];
    return (await source.listAudiobooks({ q })).items;
  }

  /**
   * Audiobookshelf's text search matches titles, not author names, so the search results are
   * merged with a scan of the library where the source can page through it.
   */
  async function libraryAudiobooks(viewer: AuthUser, name: string): Promise<AudiobookItem[]> {
    const source = audiobookSource(viewer);
    if (!source) return [];
    const [found, all] = await Promise.all([
      branch('audiobook-search', [], () => searchAudiobooks(viewer, name)),
      branch('audiobook-library', [], () => allAudiobooks(source)),
    ]);
    return [...new Map([...found, ...all].map((item) => [item.id, item])).values()];
  }

  return {
    id: BOOK_AUTHOR_SOURCE_ID,
    label: 'Books',
    roles: ['author'],
    featureIds: ['books', 'audiobooks'],

    isConfigured(): boolean {
      return options.ebooks() !== undefined || options.audiobooks() !== undefined;
    },

    async search(viewer, query): Promise<PersonSourceHit[]> {
      const [remote, ebooks, audiobooks] = await Promise.all([
        branch('author-search', [], () => authorInfo.searchAuthors(query)),
        branch('ebooks', [], () => searchEbooks(viewer, query)),
        branch('audiobooks', [], () => searchAudiobooks(viewer, query)),
      ]);

      const hits = new Map<string, PersonSourceHit>();
      const add = (rawName: string, image: string | null, knownFor: string | null): void => {
        const name = authorDisplayName(rawName);
        const key = authorMatchKey(name);
        if (key.length === 0 || name.length > MAX_NAME_LENGTH) return;
        const existing = hits.get(key);
        if (existing) {
          hits.set(key, {
            ...existing,
            imageUrl: existing.imageUrl ?? image,
            knownFor: existing.knownFor ?? knownFor,
          });
          return;
        }
        const id = encodeURIComponent(name);
        if (id.length > MAX_ID_LENGTH) return;
        hits.set(key, { id, name, imageUrl: image, roles: ['author'], knownFor, openRef: null });
      };

      for (const author of remote.slice(0, 5)) {
        add(author.name, imageUrl(author.imageUrl), author.knownFor);
      }
      for (const item of [...ebooks, ...audiobooks]) {
        for (const author of splitAuthors(item.authors)) {
          if (nameMatchesQuery(author, query)) add(author, null, item.title);
        }
      }
      return [...hits.values()];
    },

    async getPerson(viewer, id): Promise<PersonSourcePage | null> {
      let decoded = id;
      try {
        decoded = decodeURIComponent(id);
      } catch {
        // The router may already have decoded a name that contains a literal "%".
        decoded = id;
      }
      const name = authorDisplayName(decoded);
      const key = authorMatchKey(name);
      if (key.length === 0 || name.length > MAX_NAME_LENGTH) return null;

      const canRequest = isVisible(features, ['books', 'audiobooks'], viewer);
      const [ebooks, audiobooks, searched, profile] = await Promise.all([
        branch('ebooks', [], () => searchEbooks(viewer, name)),
        libraryAudiobooks(viewer, name),
        branch('book-search', [], async () =>
          canRequest ? (await bookSearch(name)).results : [],
        ),
        branch('author-info', null, () => authorInfo.getAuthor(name)),
      ]);

      const ownedEbooks = ebooks.filter((book) => matchedAuthors(book.authors, key));
      const ownedAudiobooks = audiobooks.filter((item) => matchedAuthors(item.authors, key));
      const owned = [
        ...ownedEbooks.map(ebookCredit),
        ...ownedAudiobooks.map(audiobookCredit),
      ];

      const qualified = owned.length > 0 || Boolean(profile?.isAuthor);
      if (!qualified) return null;

      const hardcoverTitles =
        profile?.source === 'hardcover'
          ? new Set(
              profile.books
                .map((book) => titleKey(book.title))
                .filter((title) => title.length > 0),
            )
          : null;

      const seen = new Set(owned.map((credit) => titleKey(credit.title)));
      const candidates = [
        ...searched
          .filter((book) => {
            if (!matchedAuthors(book.authors, key)) return false;
            if (!hardcoverTitles) return true;
            if (hardcoverTitles.has(titleKey(book.title))) return true;
            const firstAuthor = splitAuthors(book.authors)[0];
            return firstAuthor !== undefined && authorMatchKey(firstAuthor) === key;
          })
          .map(searchResultItem),
        ...(canRequest ? (profile?.books ?? []) : []).map((book) => bibliographyItem(book, name)),
      ];
      const requestable: PersonCredit[] = [];
      for (const item of candidates) {
        const itemKey = titleKey(item.title);
        if (itemKey.length === 0 || seen.has(itemKey)) continue;
        seen.add(itemKey);
        requestable.push(requestCredit(item));
      }
      requestable.sort((a, b) => (b.year ?? -1) - (a.year ?? -1));

      const rows: PersonRow[] = [];
      if (owned.length > 0) {
        rows.push({ key: 'in-library', title: 'In your library', credits: owned });
      }
      if (requestable.length > 0) {
        rows.push({
          key: 'request',
          title: 'Request',
          credits: requestable.slice(0, MAX_REQUEST_CREDITS),
        });
      }
      const facts: PersonFact[] = [];
      if (profile?.born) facts.push({ label: 'Born', value: profile.born });
      if (profile?.died) facts.push({ label: 'Died', value: profile.died });

      return {
        id: encodeURIComponent(name),
        name,
        imageUrl: imageUrl(profile?.imageUrl),
        bio: profile?.bio ?? null,
        facts,
        roles: ['author'],
        rows,
        links: profileLinks(profile),
      };
    },
  };
}
