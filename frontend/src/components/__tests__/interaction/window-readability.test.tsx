// @vitest-environment happy-dom
import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BookItem, SeerrMediaDetail } from '@homelobby/shared';
import { TitleActionsProvider } from '../../../actions';
import { FeaturesProvider } from '../../../features';
import { renderWithProviders, stubFetch } from '../../../test/dom';
import { BookDetailModal } from '../../media';
import { SeerrMediaDetailModal } from '../../views/requests/SeerrMediaDetailModal';

const EBOOK: BookItem = {
  id: 7,
  title: 'Dune',
  authors: ['Frank Herbert'],
  published: '1965-08-01',
  summary: 'Arrakis.',
  categories: ['Sci-Fi'],
  hasCover: false,
  formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
};

const MOVIE: SeerrMediaDetail = {
  id: 550,
  mediaType: 'movie',
  mediaDbId: null,
  title: 'Fight Club',
  tagline: 'Mischief. Mayhem. Soap.',
  overview: 'An insomniac office worker forms an underground club.',
  posterUrl: null,
  backdropUrl: null,
  releaseDate: '1999-10-15',
  runtime: 139,
  voteAverage: 8.4,
  genres: ['Drama'],
  status: 'available',
  status4k: 'unknown',
  releaseStatus: 'Released',
  seasons: [],
  cast: [],
};

function renderWindow(node: JSX.Element) {
  return renderWithProviders(
    <FeaturesProvider available={new Set(['books', 'audiobooks'])}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={vi.fn()}
        initialSavedItems={[]}
        initialQuotas={[]}
        skipFetch
      >
        {node}
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
}

function renderBook(categories: readonly string[]) {
  const book: BookItem = { ...EBOOK, categories: [...categories] };
  stubFetch({
    'POST /api/library/formats': {
      results: {},
      itemResults: [],
      itemMatches: [[]],
      indexedAt: {},
    },
    'GET /api/requests/books/detail': { viewerRequest: null },
  });
  return renderWindow(<BookDetailModal book={book} csrfToken="csrf-1" onClose={vi.fn()} />);
}

const TAGS = Array.from({ length: 28 }, (_, index) => `Tag ${index + 1}`);

function shownTags(): string[] {
  return within(screen.getByRole('dialog'))
    .queryAllByText(/^(Tag \d+|fantasy)$/i)
    .map((node) => node.textContent ?? '');
}

describe('readable title windows', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows 8 unique tags, reveals all on +N more, and collapses again', async () => {
    // 30 entries: "Fantasy" and "fantasy" are one tag, and the blank one is dropped.
    const { user } = renderBook(['Fantasy', 'fantasy', '', ...TAGS.slice(0, 27)]);
    const dialog = screen.getByRole('dialog');

    expect(shownTags()).toHaveLength(8);
    expect(shownTags()[0]).toBe('Fantasy');
    const more = within(dialog).getByRole('button', { name: '+20 more' });
    expect(more.getAttribute('aria-expanded')).toBe('false');

    await user.click(more);
    expect(shownTags()).toHaveLength(28);
    const less = within(dialog).getByRole('button', { name: 'Show less' });
    expect(less.getAttribute('aria-expanded')).toBe('true');

    await user.click(less);
    expect(shownTags()).toHaveLength(8);
  });

  it('counts 29 unique tags out of 30 as +21 more', () => {
    renderBook(['Fantasy', 'fantasy', ...TAGS]);
    expect(screen.getByRole('button', { name: '+21 more' })).toBeTruthy();
  });

  it('has no more button for 5 tags', () => {
    renderBook(TAGS.slice(0, 5));
    expect(shownTags()).toHaveLength(5);
    expect(screen.queryByRole('button', { name: /more$|^Show less$/ })).toBeNull();
  });

  it('renders the book description in the primary text colour', () => {
    renderBook([]);
    const classes = screen.getByText('Arrakis.').className.split(' ');
    expect(classes).toContain('text-ink');
    expect(classes).not.toContain('text-ink-secondary');
  });

  it('renders the movie overview through Synopsis', () => {
    stubFetch({ 'GET /api/requests/media/request-options': {} });
    renderWindow(
      <SeerrMediaDetailModal
        open
        detail={MOVIE}
        loading={false}
        error={null}
        submitting={false}
        csrfToken="csrf-1"
        onClose={vi.fn()}
        onSubmitRequest={vi.fn()}
      />,
    );
    const classes = screen.getByText(MOVIE.overview).className.split(' ');
    expect(classes).toContain('text-ink');
    expect(classes).toContain('text-sm');
    expect(classes).not.toContain('text-ink-secondary');
  });
});
