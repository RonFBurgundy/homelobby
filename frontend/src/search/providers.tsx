import { useState } from 'react';
import { User } from 'lucide-react';
import type {
  AudiobookItem,
  BookDiscoverItem,
  BookItem,
  BookRequestKind,
  BookSearchResult,
  ComicSeries,
  MusicDiscoveryItem,
  MusicLibraryAlbum,
  MusicLibraryArtist,
  PersonHit,
  PersonRole,
  PodcastSummary,
  SeerrMediaItem,
} from '@homelobby/shared';
import { personRef, type DetailRef } from '../detail';
import { AUDIOBOOK_FORMAT, EBOOK_FORMAT } from '../hooks/useLibraryFormats';
import {
  fetchAudiobooks,
  fetchBooks,
  fetchMediaDiscover,
  searchRequestableBooks,
} from '../services/api';
import { fetchComics } from '../services/comicsApi';
import {
  fetchMusicLibraryAlbums,
  fetchMusicLibraryArtists,
} from '../services/musicLibraryApi';
import { searchPeople } from '../services/peopleApi';
import { fetchPodcasts } from '../services/podcastsApi';
import { searchMusicUnified } from '../services/trackseerrApi';
import { ArtCard, StatusLed } from '../components/ui';
import { FeedRowFrame } from '../components/ui/FeedRowFrame';
import {
  AudiobookCoverCard,
  BookCoverCard,
  MediaPosterCard,
  MusicCoverCard,
  buildRequestableBookCardProps,
  resolveMusicDetailTarget,
} from '../components/media';
import { ComicSeriesCard } from '../components/views/comics/ComicParts';
import {
  MusicLibraryAlbumCard,
  MusicLibraryArtistCard,
} from '../components/views/musicLibrary/MusicLibraryParts';
import { PodcastCard } from '../components/views/podcasts/PodcastParts';
import { isInMusicLibrary } from '../discover/providers/music';
import { FEATURE_IDS } from '@homelobby/shared';
import { createSearchRegistry } from './registry';
import type { SearchGroup, SearchProvider, SearchRegistry, SearchRenderContext } from './types';

/** Fetch functions the built-in providers call; tests inject fakes. */
export interface SearchProviderDeps {
  readonly searchPeopleFn?: typeof searchPeople;
  readonly fetchMediaDiscoverFn?: typeof fetchMediaDiscover;
  readonly searchMusicUnifiedFn?: typeof searchMusicUnified;
  readonly fetchMusicLibraryAlbumsFn?: typeof fetchMusicLibraryAlbums;
  readonly fetchMusicLibraryArtistsFn?: typeof fetchMusicLibraryArtists;
  readonly fetchBooksFn?: typeof fetchBooks;
  readonly fetchAudiobooksFn?: typeof fetchAudiobooks;
  readonly searchRequestableBooksFn?: typeof searchRequestableBooks;
  readonly fetchComicsFn?: typeof fetchComics;
  readonly fetchPodcastsFn?: typeof fetchPodcasts;
}

function signalFetch(signal: AbortSignal): typeof fetch {
  return (input, init) => fetch(input, { ...init, signal });
}

function inferBookKind(book: BookSearchResult): BookRequestKind {
  const haystack = `${book.provider ?? ''} ${book.title}`.toLowerCase();
  return haystack.includes('audiobook') ? 'audiobook' : 'ebook';
}

function rowKeyOf(id: string): string {
  return `search-${id}`;
}

const PERSON_ROLE_LABELS: Readonly<Record<PersonRole, string>> = {
  actor: 'Actor',
  director: 'Director',
  writer: 'Writer',
  crew: 'Crew',
  artist: 'Artist',
  author: 'Author',
  narrator: 'Narrator',
};

function personHitSubtitle(hit: PersonHit): string | null {
  const roleText = hit.roles.map((role) => PERSON_ROLE_LABELS[role]).join(' · ');
  if (roleText && hit.knownFor) {
    return `${roleText} · ${hit.knownFor}`;
  }
  return hit.knownFor ?? (roleText || null);
}

function PersonSearchCard({
  hit,
  onOpen,
}: {
  readonly hit: PersonHit;
  readonly onOpen: () => void;
}): JSX.Element {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = hit.imageUrl !== null && hit.imageUrl !== '' && failedUrl !== hit.imageUrl;
  const subtitle = personHitSubtitle(hit);

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open ${hit.name}`}
      className="group snap-start flex flex-col items-center gap-2 rounded-card border border-line-subtle bg-card p-3 text-center transition-colors hover:border-amber/45 hover:bg-card-hover focus:outline-none focus-visible:ring-1 focus-visible:ring-amber"
    >
      <div className="h-24 w-24 shrink-0 overflow-hidden rounded-full border border-line bg-elevated sm:h-28 sm:w-28">
        {showImage && hit.imageUrl !== null ? (
          <img
            src={hit.imageUrl}
            alt={hit.name}
            loading="lazy"
            decoding="async"
            onError={() => setFailedUrl(hit.imageUrl)}
            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-ink-muted">
            <User className="h-8 w-8" aria-hidden="true" />
          </div>
        )}
      </div>
      <div className="min-w-0 w-full space-y-0.5">
        <p className="line-clamp-2 text-xs font-semibold leading-snug text-ink">{hit.name}</p>
        {subtitle !== null && (
          <p className="truncate text-micro text-ink-secondary">{subtitle}</p>
        )}
      </div>
    </button>
  );
}

function peopleProvider(deps: SearchProviderDeps): SearchProvider {
  const providerId = 'people';
  return {
    id: providerId,
    label: 'People',
    domain: 'people',
    order: 5,
    requiresAnyFeature: [
      FEATURE_IDS.moviesTv,
      FEATURE_IDS.music,
      FEATURE_IDS.musicLibrary,
      FEATURE_IDS.books,
      FEATURE_IDS.audiobooks,
    ],
    async search(query, signal) {
      const run = deps.searchPeopleFn ?? searchPeople;
      const res = await run(query, signalFetch(signal));
      const items: readonly PersonHit[] = res.people;
      const group: SearchGroup = {
        id: 'people',
        title: 'People',
        providerId,
        domains: ['all'],
        items,
        render: (ctx: SearchRenderContext) => (
          <FeedRowFrame
            rowKey={rowKeyOf('people')}
            title="People"
            isFocused={ctx.focusedKey === rowKeyOf('people')}
            registerRowRef={ctx.registerRowRef}
            cardDensity="square"
            fullWidth
          >
            {items.map((hit) => (
              <PersonSearchCard
                key={`search-person-${hit.sourceId}:${hit.id}`}
                hit={hit}
                onOpen={() => {
                  const target: DetailRef = hit.openRef
                    ? {
                        provider: hit.openRef.provider,
                        kind: hit.openRef.kind,
                        id: hit.openRef.id,
                      }
                    : personRef(hit.sourceId, hit.id);
                  ctx.onOpenPerson?.(target);
                }}
              />
            ))}
          </FeedRowFrame>
        ),
      };
      return [group];
    },
  };
}

function seerrMediaProvider(deps: SearchProviderDeps): SearchProvider {
  const providerId = 'seerr-media';
  return {
    id: providerId,
    label: 'Movies & TV',
    domain: 'media',
    kind: 'catalogue',
    order: 10,
    requiresAnyFeature: [FEATURE_IDS.moviesTv],
    async search(query, signal) {
      const run = deps.fetchMediaDiscoverFn ?? fetchMediaDiscover;
      const res = await run({ query }, signalFetch(signal));
      const items: readonly SeerrMediaItem[] = res.configured ? res.results : [];
      const group: SearchGroup = {
        id: 'media',
        title: 'Movies & TV',
        providerId,
        items,
        render: (ctx: SearchRenderContext) => (
          <FeedRowFrame
            rowKey={rowKeyOf('media')}
            title="Movies & TV"
            isFocused={ctx.focusedKey === rowKeyOf('media')}
            registerRowRef={ctx.registerRowRef}
            cardDensity="poster"
            fullWidth
          >
            {items.map((item) => (
              <MediaPosterCard
                key={`search-media-${item.mediaType}-${item.id}`}
                item={item}
                onOpen={(selected) => ctx.onOpenSeerrDetail(selected.mediaType, selected.id)}
              />
            ))}
          </FeedRowFrame>
        ),
      };
      return [group];
    },
  };
}

function trackseerrMusicProvider(deps: SearchProviderDeps): SearchProvider {
  const providerId = 'trackseerr-music';
  return {
    id: providerId,
    label: 'Music',
    domain: 'music',
    kind: 'catalogue',
    order: 20,
    requiresAnyFeature: [FEATURE_IDS.music],
    async search(query, signal) {
      const run = deps.searchMusicUnifiedFn ?? searchMusicUnified;
      const res = await run(query, signalFetch(signal));
      const items: MusicDiscoveryItem[] = [];
      if (res.configured) {
        const seen = new Set<string>();
        for (const item of [...res.albums, ...res.artists, ...res.tracks]) {
          const key = `${item.itemType}:${item.id}`;
          if (!seen.has(key)) {
            seen.add(key);
            items.push(item);
          }
        }
      }
      const group: SearchGroup = {
        id: 'music',
        title: 'Music',
        providerId,
        items,
        render: (ctx) => (
          <FeedRowFrame
            rowKey={rowKeyOf('music')}
            title="Music"
            isFocused={ctx.focusedKey === rowKeyOf('music')}
            registerRowRef={ctx.registerRowRef}
            cardDensity="square"
            fullWidth
          >
            {items.map((item) => {
              const target = resolveMusicDetailTarget(item);
              return (
                <MusicCoverCard
                  key={`search-music-${item.itemType}-${item.id}`}
                  item={item}
                  showRequestAction={ctx.canRequest}
                  inLibrary={isInMusicLibrary(item, ctx.libraryFormats)}
                  requestingId={ctx.musicRequestingId}
                  onRequest={ctx.onRequestMusicItem}
                  onOpenDetail={() => ctx.onOpenMusicDetail(target.kind, target.id)}
                  onOpenArtist={(artistId) => ctx.onOpenMusicDetail('artist', artistId)}
                />
              );
            })}
          </FeedRowFrame>
        ),
      };
      return [group];
    },
  };
}

type MusicLibrarySearchHit =
  | { readonly kind: 'album'; readonly album: MusicLibraryAlbum }
  | { readonly kind: 'artist'; readonly artist: MusicLibraryArtist };

function musicLibraryProvider(deps: SearchProviderDeps): SearchProvider {
  const providerId = 'music-library';
  return {
    id: providerId,
    label: 'Music library',
    domain: 'music',
    kind: 'library',
    order: 25,
    requiresAnyFeature: [FEATURE_IDS.musicLibrary],
    async search(query, signal) {
      const runAlbums = deps.fetchMusicLibraryAlbumsFn ?? fetchMusicLibraryAlbums;
      const runArtists = deps.fetchMusicLibraryArtistsFn ?? fetchMusicLibraryArtists;
      const [albumsRes, artistsRes] = await Promise.all([
        runAlbums({ q: query, limit: 12 }, signalFetch(signal)),
        runArtists({ q: query, limit: 8 }, signalFetch(signal)),
      ]);
      const items: MusicLibrarySearchHit[] = [];
      if (albumsRes.configured) {
        for (const album of albumsRes.items) {
          items.push({ kind: 'album', album });
        }
      }
      if (artistsRes.configured) {
        for (const artist of artistsRes.items) {
          items.push({ kind: 'artist', artist });
        }
      }
      const group: SearchGroup = {
        id: 'library-music',
        title: 'In your music library',
        providerId,
        items,
        render: (ctx) => (
          <FeedRowFrame
            rowKey={rowKeyOf('library-music')}
            title="In your music library"
            isFocused={ctx.focusedKey === rowKeyOf('library-music')}
            registerRowRef={ctx.registerRowRef}
            cardDensity="square"
            fullWidth
          >
            {items.map((hit) =>
              hit.kind === 'album' ? (
                <MusicLibraryAlbumCard
                  key={`search-lib-music-album-${hit.album.sourceId}:${hit.album.id}`}
                  album={hit.album}
                  inLibrary
                  onOpen={(selected) => ctx.onOpenMusicLibraryAlbum?.(selected)}
                  onOpenArtist={(artist) => ctx.onOpenMusicLibraryArtist?.(artist)}
                />
              ) : (
                <MusicLibraryArtistCard
                  key={`search-lib-music-artist-${hit.artist.sourceId}:${hit.artist.id}`}
                  artist={hit.artist}
                  inLibrary
                  onOpen={(selected) => ctx.onOpenMusicLibraryArtist?.(selected)}
                />
              ),
            )}
          </FeedRowFrame>
        ),
      };
      return [group];
    },
  };
}

function calibreBooksProvider(deps: SearchProviderDeps): SearchProvider {
  const providerId = 'calibre-web-books';
  return {
    id: providerId,
    label: 'Books',
    domain: 'books',
    kind: 'library',
    order: 30,
    requiresAnyFeature: [FEATURE_IDS.books],
    async search(query, signal) {
      const run = deps.fetchBooksFn ?? fetchBooks;
      const res = await run({ feed: 'all', query }, signalFetch(signal));
      const items: readonly BookItem[] = res.configured ? res.books : [];
      const group: SearchGroup = {
        id: 'library-books',
        title: 'In book library',
        providerId,
        items,
        render: (ctx) => (
          <FeedRowFrame
            rowKey={rowKeyOf('library-books')}
            title="In book library"
            isFocused={ctx.focusedKey === rowKeyOf('library-books')}
            registerRowRef={ctx.registerRowRef}
            cardDensity="poster"
            fullWidth
          >
            {items.map((book) => (
              <BookCoverCard
                key={`search-lib-book-${book.id}`}
                book={book}
                showFormats
                onOpen={ctx.onOpenLibraryBook}
              />
            ))}
          </FeedRowFrame>
        ),
      };
      return [group];
    },
  };
}

function audiobookshelfProvider(deps: SearchProviderDeps): SearchProvider {
  const providerId = 'audiobookshelf';
  return {
    id: providerId,
    label: 'Audiobooks',
    domain: 'audiobooks',
    kind: 'library',
    order: 40,
    requiresAnyFeature: [FEATURE_IDS.audiobooks],
    async search(query, signal) {
      const run = deps.fetchAudiobooksFn ?? fetchAudiobooks;
      const res = await run({ q: query, limit: 16 }, signalFetch(signal));
      const items: readonly AudiobookItem[] = res.configured ? res.items : [];
      const group: SearchGroup = {
        id: 'library-audiobooks',
        title: 'In your audiobook library',
        providerId,
        domains: ['books', 'audiobooks'],
        items,
        render: (ctx) => (
          <FeedRowFrame
            rowKey={rowKeyOf('library-audiobooks')}
            title="In your audiobook library"
            isFocused={ctx.focusedKey === rowKeyOf('library-audiobooks')}
            registerRowRef={ctx.registerRowRef}
            cardDensity="square"
            fullWidth
          >
            {items.map((item) => (
              <AudiobookCoverCard
                key={`search-lib-audiobook-${item.id}`}
                item={item}
                onOpen={ctx.onOpenAudiobook}
              />
            ))}
          </FeedRowFrame>
        ),
      };
      return [group];
    },
  };
}

export function bookSearchResultToDiscoverItem(book: BookSearchResult): BookDiscoverItem {
  const rawRating = book.rating?.trim();
  const parsedRating =
    rawRating !== undefined && rawRating.length > 0 ? Number(rawRating) : Number.NaN;
  return {
    id: book.externalId,
    title: book.title,
    authors: book.authors,
    year: book.publishYear,
    coverUrl: book.coverUrl,
    description: book.description ?? null,
    rating: Number.isFinite(parsedRating) ? parsedRating : null,
    isbn: book.isbn,
    seriesName: book.seriesName ?? null,
    seriesPosition: book.seriesPosition ?? null,
    provider: (book.provider ?? '').toLowerCase().includes('hardcover')
      ? 'hardcover'
      : 'openlibrary',
    genres: [],
  };
}

function renderRequestableBook(book: BookSearchResult, ctx: SearchRenderContext): JSX.Element {
  const kind: BookRequestKind =
    ctx.domainFilter === 'audiobooks' ? 'audiobook' : inferBookKind(book);
  const isRequested = ctx.requestedBookIds.has(book.externalId);
  const hasEbook = ctx.libraryFormats?.has(book.title, EBOOK_FORMAT, book.authors) ?? false;
  const hasAudiobook = ctx.libraryFormats?.has(book.title, AUDIOBOOK_FORMAT, book.authors) ?? false;

  const statusLed =
    hasEbook || hasAudiobook ? (
      <StatusLed
        state="available"
        label={
          hasEbook && hasAudiobook
            ? 'In ebook and audiobook library'
            : hasEbook
              ? 'In ebook library'
              : 'In audiobook library'
        }
      />
    ) : isRequested ? (
      <StatusLed state="pending" label="Requested" />
    ) : undefined;

  const cardProps = buildRequestableBookCardProps({
    book,
    kind,
    status: statusLed,
    onOpen: ctx.onOpenDiscoverBook
      ? () => ctx.onOpenDiscoverBook?.(bookSearchResultToDiscoverItem(book), kind)
      : undefined,
  });

  return <ArtCard key={`search-req-book-${book.externalId}`} {...cardProps} />;
}

function bookRequestsProvider(deps: SearchProviderDeps): SearchProvider {
  const providerId = 'book-requests';
  return {
    id: providerId,
    label: 'Book requests',
    domain: 'books',
    kind: 'catalogue',
    order: 50,
    requiresAnyFeature: [FEATURE_IDS.books, FEATURE_IDS.audiobooks],
    async search(query, signal) {
      const run = deps.searchRequestableBooksFn ?? searchRequestableBooks;
      const res = await run(query, signalFetch(signal));
      const items: readonly BookSearchResult[] = res.results;
      const group: SearchGroup = {
        id: 'requestable-books',
        title: 'Request Books & Audiobooks',
        providerId,
        domains: ['books', 'audiobooks'],
        items,
        render: (ctx) => (
          <FeedRowFrame
            rowKey={rowKeyOf('requestable-books')}
            title={
              ctx.domainFilter === 'audiobooks'
                ? 'Request audiobooks'
                : 'Request Books & Audiobooks'
            }
            isFocused={ctx.focusedKey === rowKeyOf('requestable-books')}
            registerRowRef={ctx.registerRowRef}
            cardDensity="poster"
            fullWidth
          >
            {items.map((book) => renderRequestableBook(book, ctx))}
          </FeedRowFrame>
        ),
      };
      return [group];
    },
  };
}

function libraryComicsProvider(deps: SearchProviderDeps): SearchProvider {
  const providerId = 'library-comics';
  return {
    id: providerId,
    label: 'Comics',
    domain: 'comics',
    kind: 'library',
    order: 60,
    requiresAnyFeature: [FEATURE_IDS.comics],
    async search(query, signal) {
      const run = deps.fetchComicsFn ?? fetchComics;
      const res = await run({ q: query, limit: 16 }, signalFetch(signal));
      const items: readonly ComicSeries[] = res.configured ? res.items : [];
      const group: SearchGroup = {
        id: 'library-comics',
        title: 'In your comics library',
        providerId,
        items,
        render: (ctx) => (
          <FeedRowFrame
            rowKey={rowKeyOf('library-comics')}
            title="In your comics library"
            isFocused={ctx.focusedKey === rowKeyOf('library-comics')}
            registerRowRef={ctx.registerRowRef}
            cardDensity="poster"
            fullWidth
          >
            {items.map((series) => (
              <ComicSeriesCard
                key={`search-lib-comic-${series.sourceId}:${series.id}`}
                series={series}
                onOpen={(selected) => ctx.onOpenComic?.(selected)}
              />
            ))}
          </FeedRowFrame>
        ),
      };
      return [group];
    },
  };
}

function libraryPodcastsProvider(deps: SearchProviderDeps): SearchProvider {
  const providerId = 'library-podcasts';
  return {
    id: providerId,
    label: 'Podcasts',
    domain: 'podcasts',
    kind: 'library',
    order: 70,
    requiresAnyFeature: [FEATURE_IDS.podcasts],
    async search(query, signal) {
      const run = deps.fetchPodcastsFn ?? fetchPodcasts;
      const res = await run({ q: query, limit: 16 }, signalFetch(signal));
      const items: readonly PodcastSummary[] = res.configured ? res.items : [];
      const group: SearchGroup = {
        id: 'library-podcasts',
        title: 'In your podcasts',
        providerId,
        items,
        render: (ctx) => (
          <FeedRowFrame
            rowKey={rowKeyOf('library-podcasts')}
            title="In your podcasts"
            isFocused={ctx.focusedKey === rowKeyOf('library-podcasts')}
            registerRowRef={ctx.registerRowRef}
            cardDensity="square"
            fullWidth
          >
            {items.map((podcast) => (
              <PodcastCard
                key={`search-lib-podcast-${podcast.sourceId}:${podcast.id}`}
                podcast={podcast}
                onOpen={(selected) => ctx.onOpenPodcast?.(selected)}
              />
            ))}
          </FeedRowFrame>
        ),
      };
      return [group];
    },
  };
}

let defaultRegistry: SearchRegistry | null = null;

/** The app-wide registry unified search runs against. Register extra providers at startup. */
export function getDefaultSearchRegistry(): SearchRegistry {
  defaultRegistry ??= createDefaultSearchRegistry();
  return defaultRegistry;
}

/** The built-in providers, in today's render order. */
export function createDefaultSearchRegistry(deps: SearchProviderDeps = {}): SearchRegistry {
  const registry = createSearchRegistry();
  registry.register(peopleProvider(deps));
  registry.register(seerrMediaProvider(deps));
  registry.register(trackseerrMusicProvider(deps));
  registry.register(musicLibraryProvider(deps));
  registry.register(calibreBooksProvider(deps));
  registry.register(audiobookshelfProvider(deps));
  registry.register(bookRequestsProvider(deps));
  registry.register(libraryComicsProvider(deps));
  registry.register(libraryPodcastsProvider(deps));
  return registry;
}
