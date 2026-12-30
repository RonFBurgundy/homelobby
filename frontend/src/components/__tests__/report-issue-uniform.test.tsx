import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type {
  AudiobookItem,
  BookItem,
  MusicDetailResponse,
  RecentRequestItem,
  SeerrMediaDetail,
} from '@homelobby/shared';
import { FeaturesProvider } from '../../features';
import {
  AudiobookDetailModal,
  BookDetailModal,
  ReportIssueButton,
} from '../media';
import { Modal } from '../ui';
import {
  SEERR_ISSUE_UNAVAILABLE_REASON,
  buildBookReport,
} from '../views/issues/issuesRegistry';
import { MusicDetailModal, type MusicDetailData } from '../views/requests/MusicDetailModal';
import { RequestDetailModal } from '../views/requests/RequestDetailModal';
import { SeerrMediaDetailModal } from '../views/requests/SeerrMediaDetailModal';

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

const sampleBook: BookItem = {
  id: 7,
  title: 'Dune',
  authors: ['Frank Herbert'],
  published: '1965-08-01',
  summary: 'Arrakis.',
  categories: ['Sci-Fi'],
  hasCover: false,
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
};

const sampleAudiobook: AudiobookItem = {
  id: 'ab-1',
  libraryId: 'lib-1',
  title: 'Project Hail Mary',
  subtitle: null,
  authors: ['Andy Weir'],
  narrators: ['Ray Porter'],
  seriesName: null,
  genres: ['Sci-Fi'],
  publishedYear: '2021',
  description: 'Space rescue.',
  durationSeconds: 3600,
  numChapters: 12,
  coverUrl: '/api/audiobooks/ab-1/cover',
  addedAt: '2026-01-10T00:00:00.000Z',
  downloadUrl: '/api/audiobooks/ab-1/download',
};

const sampleSeerrMovie: SeerrMediaDetail = {
  id: 603,
  mediaType: 'movie',
  mediaDbId: 42,
  title: 'The Matrix',
  tagline: 'Welcome to the Real World.',
  overview: 'A computer hacker learns about the true nature of reality.',
  posterUrl: null,
  backdropUrl: null,
  releaseDate: '1999-03-31',
  runtime: 136,
  voteAverage: 8.7,
  genres: ['Action', 'Sci-Fi'],
  status: 'available',
  status4k: 'unknown',
  releaseStatus: 'Released',
  seasons: [],
  cast: [],
  recommendations: [],
  trailerUrl: null,
  collection: null,
};

const sampleAlbumDetail: MusicDetailResponse = {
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

const sampleRequestItem: RecentRequestItem = {
  id: 'seerr:1',
  sourceId: 'seerr',
  domain: 'media',
  mediaType: 'movie',
  externalId: '603',
  title: 'The Matrix',
  subtitle: '1999',
  imageUrl: null,
  status: 'available',
  requestedBy: 'alice',
  canCancel: false,
  cancelRemovesRecordOnly: false,
  createdAt: '2026-01-01T00:00:00Z',
  group: null,
  book: null,
};

describe('Modal headerActions', () => {
  it('renders headerActions immediately left of the close button with gap-1', () => {
    const html = renderToStaticMarkup(
      <Modal
        open
        onClose={vi.fn()}
        title="Sample"
        headerActions={<span data-test="hdr-action">Action</span>}
      >
        <p>Body</p>
      </Modal>,
    );
    expect(html).toContain('data-test="hdr-action"');
    expect(html).toContain('gap-1');
    const actionIdx = html.indexOf('data-test="hdr-action"');
    const closeIdx = html.indexOf('aria-label="Close"');
    const bodyIdx = html.indexOf('<p>Body</p>');
    expect(actionIdx).toBeGreaterThan(-1);
    expect(closeIdx).toBeGreaterThan(actionIdx);
    expect(bodyIdx).toBeGreaterThan(closeIdx);
  });
});

describe('ReportIssueButton', () => {
  it('renders an enabled ToolButton when descriptor and csrfToken are present and issues is on', () => {
    const html = renderToStaticMarkup(
      <FeaturesProvider available={new Set(['issues'])}>
        <ReportIssueButton
          descriptor={buildBookReport('book', '7', 'Dune', 'Frank Herbert')}
          csrfToken="csrf-1"
        />
      </FeaturesProvider>,
    );
    expect(html).toContain('aria-label="Report issue"');
    expect(html).toContain('<span class="hidden sm:inline">Report issue</span>');
    expect(html).toContain('h-8 min-h-0');
    expect(html).not.toContain('disabled=""');
  });

  it('renders disabled with title and visually hidden text when descriptor is null and unavailableReason is set', () => {
    const html = renderToStaticMarkup(
      <FeaturesProvider available={new Set(['issues'])}>
        <ReportIssueButton
          descriptor={null}
          csrfToken="csrf-1"
          unavailableReason={SEERR_ISSUE_UNAVAILABLE_REASON}
        />
      </FeaturesProvider>,
    );
    expect(html).toContain('disabled=""');
    expect(html).toContain(`title="${SEERR_ISSUE_UNAVAILABLE_REASON}"`);
    expect(html).toContain('class="sr-only"');
    expect(html).toContain(SEERR_ISSUE_UNAVAILABLE_REASON);
  });

  it('renders nothing when descriptor is null without a reason, when issues is off, or when csrfToken is null', () => {
    const noReason = renderToStaticMarkup(
      <FeaturesProvider available={new Set(['issues'])}>
        <ReportIssueButton descriptor={null} csrfToken="csrf-1" />
      </FeaturesProvider>,
    );
    expect(noReason).toBe('');

    const featureOff = renderToStaticMarkup(
      <FeaturesProvider available={new Set(['movies_tv'])}>
        <ReportIssueButton
          descriptor={buildBookReport('book', '7', 'Dune')}
          csrfToken="csrf-1"
        />
      </FeaturesProvider>,
    );
    expect(featureOff).toBe('');

    const noCsrf = renderToStaticMarkup(
      <FeaturesProvider available={new Set(['issues'])}>
        <ReportIssueButton
          descriptor={buildBookReport('book', '7', 'Dune')}
          csrfToken={null}
        />
      </FeaturesProvider>,
    );
    expect(noCsrf).toBe('');
  });
});

describe('Uniform header Report issue control across all five title modals', () => {
  const wrap = (node: JSX.Element): string =>
    renderToStaticMarkup(<FeaturesProvider available={new Set(['issues'])}>{node}</FeaturesProvider>);

  it('SeerrMediaDetailModal renders exactly one Report issue button in the header (enabled with mediaDbId, disabled without)', () => {
    const enabledHtml = wrap(
      <SeerrMediaDetailModal
        open
        detail={sampleSeerrMovie}
        loading={false}
        error={null}
        submitting={false}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onSubmitRequest={vi.fn()}
      />,
    );
    expect(countOccurrences(enabledHtml, 'aria-label="Report issue"')).toBe(1);
    expect(enabledHtml.indexOf('aria-label="Report issue"')).toBeGreaterThan(
      enabledHtml.indexOf('data-action-surface="window"'),
    );
    expect(enabledHtml).not.toContain(SEERR_ISSUE_UNAVAILABLE_REASON);

    const disabledHtml = wrap(
      <SeerrMediaDetailModal
        open
        detail={{ ...sampleSeerrMovie, mediaDbId: null, status: 'unknown' }}
        loading={false}
        error={null}
        submitting={false}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onSubmitRequest={vi.fn()}
      />,
    );
    expect(countOccurrences(disabledHtml, 'aria-label="Report issue"')).toBe(1);
    expect(disabledHtml.indexOf('aria-label="Report issue"')).toBeGreaterThan(
      disabledHtml.indexOf('data-action-surface="window"'),
    );
    expect(disabledHtml).toContain(`title="${SEERR_ISSUE_UNAVAILABLE_REASON}"`);
    expect(disabledHtml).toContain(`<span id="`);
    expect(disabledHtml).toContain(SEERR_ISSUE_UNAVAILABLE_REASON);
  });

  it('BookDetailModal renders exactly one Report issue button in the window tool row', () => {
    const html = wrap(<BookDetailModal book={sampleBook} onClose={vi.fn()} csrfToken="csrf-1" />);
    expect(countOccurrences(html, 'aria-label="Report issue"')).toBe(1);
    expect(html.indexOf('aria-label="Report issue"')).toBeGreaterThan(
      html.indexOf('data-action-surface="window"'),
    );
  });

  it('AudiobookDetailModal renders exactly one Report issue button in the window tool row', () => {
    const html = wrap(
      <AudiobookDetailModal item={sampleAudiobook} onClose={vi.fn()} csrfToken="csrf-1" />,
    );
    expect(countOccurrences(html, 'aria-label="Report issue"')).toBe(1);
    expect(html.indexOf('aria-label="Report issue"')).toBeGreaterThan(
      html.indexOf('data-action-surface="window"'),
    );
    expect(html).toContain('Open the downloaded file in your preferred audiobook player app.');
  });

  it('MusicDetailModal renders exactly one Report issue button in the header for artist, album, and track with id', () => {
    const albumHtml = wrap(
      <MusicDetailModal
        open
        detail={sampleAlbumDetail}
        loading={false}
        error={null}
        requestingId={null}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onOpenAlbum={vi.fn()}
        onRequestDiscoveryItem={vi.fn()}
        onRequestCustom={vi.fn()}
      />,
    );
    expect(countOccurrences(albumHtml, 'aria-label="Report issue"')).toBe(1);
    expect(albumHtml.indexOf('aria-label="Report issue"')).toBeGreaterThan(
      albumHtml.indexOf('data-action-surface="window"'),
    );

    const trackDetail = {
      ...sampleAlbumDetail,
      kind: 'track',
      id: 'trk-9',
      title: 'Aerodynamic',
    } as unknown as MusicDetailData;
    const trackHtml = wrap(
      <MusicDetailModal
        open
        detail={trackDetail}
        loading={false}
        error={null}
        requestingId={null}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onOpenAlbum={vi.fn()}
        onRequestDiscoveryItem={vi.fn()}
        onRequestCustom={vi.fn()}
      />,
    );
    expect(countOccurrences(trackHtml, 'aria-label="Report issue"')).toBe(1);

    const trackWithoutId = { ...trackDetail, id: '' } as unknown as MusicDetailData;
    const noIdHtml = wrap(
      <MusicDetailModal
        open
        detail={trackWithoutId}
        loading={false}
        error={null}
        requestingId={null}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onOpenAlbum={vi.fn()}
        onRequestDiscoveryItem={vi.fn()}
        onRequestCustom={vi.fn()}
      />,
    );
    expect(noIdHtml).not.toContain('Report issue');
  });

  it('RequestDetailModal renders exactly one Report issue button in the header for media, music, and books', () => {
    const mediaHtml = wrap(
      <RequestDetailModal
        item={sampleRequestItem}
        source={null}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onViewRequest={vi.fn()}
        onOpenFocus={vi.fn()}
      />,
    );
    expect(countOccurrences(mediaHtml, 'aria-label="Report issue"')).toBe(1);
    expect(mediaHtml.indexOf('aria-label="Report issue"')).toBeGreaterThan(
      mediaHtml.indexOf('data-action-surface="window"'),
    );
    expect(mediaHtml).not.toContain(SEERR_ISSUE_UNAVAILABLE_REASON);

    const unavailableMediaHtml = wrap(
      <RequestDetailModal
        item={{ ...sampleRequestItem, externalId: null }}
        source={null}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onViewRequest={vi.fn()}
        onOpenFocus={vi.fn()}
      />,
    );
    expect(countOccurrences(unavailableMediaHtml, 'aria-label="Report issue"')).toBe(1);
    expect(unavailableMediaHtml).toContain(`title="${SEERR_ISSUE_UNAVAILABLE_REASON}"`);

    const musicHtml = wrap(
      <RequestDetailModal
        item={{
          ...sampleRequestItem,
          id: 'music:r1',
          sourceId: 'trackseerr',
          domain: 'music',
          mediaType: 'album',
          externalId: 'r1',
          title: 'Discovery',
          subtitle: 'Daft Punk',
        }}
        source={null}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onViewRequest={vi.fn()}
        onOpenFocus={vi.fn()}
      />,
    );
    expect(countOccurrences(musicHtml, 'aria-label="Report issue"')).toBe(1);

    const bookHtml = wrap(
      <RequestDetailModal
        item={{
          ...sampleRequestItem,
          id: 'book:4',
          sourceId: 'books',
          domain: 'books',
          mediaType: 'book',
          externalId: 'ol-4',
          title: 'Dune',
          subtitle: 'Frank Herbert',
          book: { requestId: 4, kind: 'ebook', authors: ['Frank Herbert'], publishYear: 1965, isbn: null },
        }}
        source={null}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onViewRequest={vi.fn()}
        onOpenFocus={vi.fn()}
      />,
    );
    expect(countOccurrences(bookHtml, 'aria-label="Report issue"')).toBe(1);
  });
});
