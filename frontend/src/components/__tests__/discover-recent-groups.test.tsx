import { clickRecentRequestCard } from './recentCardClick';
import { isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi, type Mock } from 'vitest';
import type { MusicDetailResponse, RecentRequestItem, SeerrMediaDetail } from '@homelobby/shared';
import { RecentRequestCard } from '../views/RecentRequestCard';
import { createDefaultDiscoverRegistry } from '../../discover/registry';
import { isRecentRowHidden } from '../views/recentRequestScope';
import { BookRequestModal } from '../media';
import { SeerrMediaDetailModal } from '../views/requests/SeerrMediaDetailModal';
import { MusicDetailModal } from '../views/requests/MusicDetailModal';

const groupItem: RecentRequestItem = {
  id: 'music-group:u1|playlist:p1',
  sourceId: 'trackseerr',
  domain: 'music',
  mediaType: 'track',
  externalId: 'playlist:p1',
  title: 'Cottagecore Mix',
  subtitle: '3 tracks',
  imageUrl: null,
  status: 'processing',
  requestedBy: 'alice',
  canCancel: false,
  cancelRemovesRecordOnly: false,
  createdAt: '2025-12-15T03:00:00.000Z',
  group: { id: 'playlist:p1', kind: 'playlist', label: 'Cottagecore Mix', count: 3, availableCount: 1 },
  book: null,
};

describe('RecentRequestCard grouped requests', () => {
  it('renders group title, chip, availability and accessible name', () => {
    const html = renderToStaticMarkup(
      <RecentRequestCard
        req={groupItem}
        onNavigate={vi.fn()}
        onOpen={vi.fn()}
      />,
    );
    expect(html).toContain('Cottagecore Mix');
    expect(html).toContain('>Playlist<');
    expect(html).not.toContain('Playlist ·');
    expect(html).toContain('1 of 3 available');
    expect(html).not.toContain('3 tracks');
    expect(html).toContain('aria-label="Cottagecore Mix, 3 requests, Processing"');
  });

  it('opens the request detail when a group card is clicked', () => {
    const onNavigate = vi.fn();
    const onOpen = vi.fn();
    const element: unknown = RecentRequestCard({
      req: { ...groupItem, mediaType: 'album' },
      onNavigate,
      onOpen,
    });
    expect(isValidElement(element)).toBe(true);
    clickRecentRequestCard(element);
    expect(onOpen).toHaveBeenCalledWith({ ...groupItem, mediaType: 'album' });
    expect(onNavigate).not.toHaveBeenCalled();
  });
});

const bookItem: RecentRequestItem = {
  id: 'book:7',
  sourceId: 'books',
  domain: 'books',
  mediaType: 'audiobook',
  externalId: 'ol-77',
  title: 'Dune',
  subtitle: 'Frank Herbert',
  imageUrl: 'https://covers.example.com/dune.jpg',
  status: 'available',
  requestedBy: 'alice',
  canCancel: false,
  cancelRemovesRecordOnly: false,
  createdAt: '2025-12-15T03:00:00.000Z',
  group: null,
  book: { requestId: 7, kind: 'audiobook', authors: ['Frank Herbert'], publishYear: 1965, isbn: null },
};

function clickCard(req: RecentRequestItem, handlers: {
  onNavigate?: Mock<(tab: string) => void>;
  onOpen?: Mock<(req: RecentRequestItem) => void>;
}): void {
  const element: unknown = RecentRequestCard({
    req,
    onNavigate: handlers.onNavigate ?? vi.fn(),
    onOpen: handlers.onOpen ?? vi.fn(),
  });
  clickRecentRequestCard(element);
}

describe('Recently Requested filter scope', () => {
  const scopeForRecentRequests = createDefaultDiscoverRegistry().recentScopeFor;

  it('maps each Discover filter to its server-side scope', () => {
    expect(scopeForRecentRequests('all')).toBeNull();
    expect(scopeForRecentRequests('movies')).toEqual({ domain: 'media', mediaType: 'movie' });
    expect(scopeForRecentRequests('tv')).toEqual({ domain: 'media', mediaType: 'tv' });
    expect(scopeForRecentRequests('music')).toEqual({ domain: 'music' });
    expect(scopeForRecentRequests('books')).toEqual({ domain: 'books' });
    expect(scopeForRecentRequests('audiobooks')).toEqual({ domain: 'books', mediaType: 'audiobook' });
  });

  it('suppresses the row when the layout pref hides it', () => {
    expect(isRecentRowHidden([{ key: 'recently_requested', hidden: true }])).toBe(true);
    expect(isRecentRowHidden([{ key: 'recently_requested', hidden: false }])).toBe(false);
    expect(isRecentRowHidden([{ key: 'other', hidden: true }])).toBe(false);
    expect(isRecentRowHidden([])).toBe(false);
  });
});

describe('RecentRequestCard click routing', () => {
  it('opens the book request view for book items instead of navigating', () => {
    const onNavigate = vi.fn();
    const onOpen = vi.fn();
    clickCard(bookItem, { onNavigate, onOpen });
    expect(onOpen).toHaveBeenCalledWith(bookItem);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('passes the request along to media and music openers', () => {
    const onOpen = vi.fn();
    const movie: RecentRequestItem = {
      ...bookItem, id: 'm1', sourceId: 'seerr', domain: 'media', mediaType: 'movie', externalId: '603', book: null,
    };
    clickCard(movie, { onOpen });
    expect(onOpen).toHaveBeenCalledWith(movie);
    const album: RecentRequestItem = {
      ...bookItem, id: 'a1', sourceId: 'trackseerr', domain: 'music', mediaType: 'album', externalId: 'alb-1', book: null,
    };
    clickCard(album, { onOpen });
    expect(onOpen).toHaveBeenCalledWith(album);
  });
});

describe('BookRequestModal existing-request mode', () => {
  const book = {
    id: 'ol-77',
    title: 'Dune',
    authors: ['Frank Herbert'],
    year: 1965,
    coverUrl: null,
    description: null,
    rating: null,
    isbn: null,
    seriesName: null,
    seriesPosition: null,
    provider: 'openlibrary' as const,
  };

  it('shows status chip and View request, hides request actions and provider', () => {
    const html = renderToStaticMarkup(
      <BookRequestModal
        book={book}
        csrfToken="csrf"
        onClose={vi.fn()}
        existingRequest={{ kind: 'audiobook', status: 'processing', onViewRequest: vi.fn() }}
      />,
    );
    expect(html).toContain('View request');
    expect(html).toContain('Processing');
    expect(html).not.toContain('Request eBook');
    expect(html).not.toContain('Request audiobook');
    expect(html).not.toContain('Open Library');
    expect(html).not.toContain('Open in library');
    expect(html).not.toContain('book-request-note');
  });

  it('offers Open in library only when available', () => {
    const html = renderToStaticMarkup(
      <BookRequestModal
        book={book}
        csrfToken="csrf"
        onClose={vi.fn()}
        existingRequest={{
          kind: 'ebook',
          status: 'available',
          onViewRequest: vi.fn(),
          onOpenLibrary: vi.fn(),
        }}
      />,
    );
    expect(html).toContain('Open in library');
    expect(html).toContain('View request');
  });
});

describe('detail modals View request action', () => {
  const seerrDetail: SeerrMediaDetail = {
    id: 603,
    mediaType: 'movie',
    title: 'The Matrix',
    tagline: null,
    overview: 'A hacker learns the truth.',
    releaseDate: '1999-03-31',
    runtime: 136,
    voteAverage: 8.2,
    posterUrl: null,
    backdropUrl: null,
    genres: [],
    status: 'unknown',
    status4k: 'unknown',
    releaseStatus: null,
    seasons: [],
  };
  const renderSeerr = (onViewRequest?: () => void): string =>
    renderToStaticMarkup(
      <SeerrMediaDetailModal
        open={true}
        detail={seerrDetail}
        loading={false}
        error={null}
        submitting={false}
        onClose={vi.fn()}
        onSubmitRequest={vi.fn()}
        onViewRequest={onViewRequest}
      />,
    );

  it('Seerr modal shows View request only when opened from the row (inside split menu when requestable, direct when available)', () => {
    // When requestable, View request collapses into the split button caret menu
    expect(renderSeerr(vi.fn())).toContain('aria-label="More request options"');
    expect(renderSeerr()).not.toContain('aria-label="More request options"');

    // When available, View request is the sole request-group button when provided and absent otherwise
    const availableHtml = renderToStaticMarkup(
      <SeerrMediaDetailModal
        open={true}
        detail={{ ...seerrDetail, status: 'available' }}
        loading={false}
        error={null}
        submitting={false}
        onClose={vi.fn()}
        onSubmitRequest={vi.fn()}
        onViewRequest={vi.fn()}
      />,
    );
    expect(availableHtml).toContain('View request');
    const availableNoHandler = renderToStaticMarkup(
      <SeerrMediaDetailModal
        open={true}
        detail={{ ...seerrDetail, status: 'available' }}
        loading={false}
        error={null}
        submitting={false}
        onClose={vi.fn()}
        onSubmitRequest={vi.fn()}
      />,
    );
    expect(availableNoHandler).not.toContain('View request');
    expect(availableNoHandler).not.toContain('data-tool-row="primary"');
  });

  it('Music modal shows View request only when opened from the row', () => {
    const detail: MusicDetailResponse = {
      kind: 'album',
      id: 'alb-1',
      title: 'Discovery',
      artist: 'Daft Punk',
      coverUrl: null,
      releaseDate: '2001-03-12',
      status: 'in_library',
      tracks: [],
      albums: [],
    };
    const render = (onViewRequest?: () => void): string =>
      renderToStaticMarkup(
        <MusicDetailModal
          open={true}
          detail={detail}
          loading={false}
          error={null}
          requestingId={null}
          onClose={vi.fn()}
          onOpenAlbum={vi.fn()}
          onRequestDiscoveryItem={vi.fn()}
          onRequestCustom={vi.fn()}
          onViewRequest={onViewRequest}
        />,
      );
    expect(render(vi.fn())).toContain('View request');
    expect(render()).not.toContain('View request');
  });
});
