// @vitest-environment happy-dom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BookItem } from '@homelobby/shared';
import { TitleActionsProvider } from '../../../actions';
import {
  DetailHost,
  bookRef,
  bookSeriesRef,
  createDefaultDetailRegistry,
  createDetailRegistry,
  useDetailHost,
  type DetailRef,
  type DetailRegistry,
} from '../../../detail';
import { createBookSeriesProvider } from '../../../detail/bookSeriesProvider';
import { FeaturesProvider } from '../../../features';
import { resetLayersForTests } from '../../../navigation/layers';
import { errorResponse, renderWithProviders, stubFetch } from '../../../test/dom';

function makeBook(id: number, title: string, position: number): BookItem {
  return {
    id,
    title,
    authors: ['Brandon Sanderson'],
    published: '2006-07-17',
    summary: 'Ash.',
    categories: [],
    hasCover: false,
    formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
    seriesName: 'Mistborn',
    seriesPosition: position,
  };
}

function booksBody(books: readonly BookItem[]) {
  return {
    configured: true,
    feed: 'all',
    query: 'Mistborn',
    books,
    hasMore: false,
    nextOffset: null,
  };
}

const NO_AUDIOBOOKS = { configured: true, items: [], total: 0 };
const NO_REQUESTABLE = { query: 'Mistborn', source: 'openlibrary', results: [] };

const FIRST = makeBook(1, 'The Final Empire', 1);
const SECOND = makeBook(2, 'The Well of Ascension', 2);

function server(books: () => unknown) {
  return stubFetch({
    'GET /api/books': books,
    'GET /api/audiobooks': NO_AUDIOBOOKS,
    'GET /api/requests/books/search': NO_REQUESTABLE,
    'POST /api/library/formats': {
      results: {},
      itemResults: [],
      itemMatches: [[]],
      indexedAt: {},
    },
    'GET /api/requests/books/detail': { viewerRequest: null },
  });
}

const navigate = vi.fn();

function Harness({
  providers,
  start = bookRef(FIRST),
}: {
  readonly providers?: DetailRegistry;
  readonly start?: DetailRef;
}): JSX.Element {
  const host = useDetailHost();
  const registry = useRef(providers ?? createDefaultDetailRegistry()).current;
  return (
    <FeaturesProvider available={new Set(['books', 'audiobooks'])}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        username="alice"
        isAdmin={false}
        navigate={navigate}
        openDetail={host.openDetail}
        initialSavedItems={[]}
        initialQuotas={[]}
        skipFetch
      >
        <button type="button" onClick={() => host.openDetail(start)}>
          Start
        </button>
        <DetailHost
          registry={registry}
          state={host}
          csrfToken="csrf-1"
          isAdmin={false}
          onNavigate={navigate}
        />
      </TitleActionsProvider>
    </FeaturesProvider>
  );
}

async function openTitleWindow() {
  const view = renderWithProviders(<Harness />);
  await view.user.click(screen.getByRole('button', { name: 'Start' }));
  return view;
}

/** The series control in the title window: `tool` is the tool row key, `chip` the header chip. */
function seriesControl(which: 'tool' | 'chip'): HTMLElement {
  const buttons = screen.getAllByRole('button', { name: 'Open series Mistborn' });
  const found = buttons.find((b) => (b.closest('[data-tool-row="tools"]') !== null) === (which === 'tool'));
  if (!found) throw new Error(`No series ${which}`);
  return found;
}

/** The window on top of the stack; covered ones are hidden from the accessibility tree. */
function topWindow(): HTMLElement {
  const dialogs = screen.getAllByRole('dialog');
  const top = dialogs[dialogs.length - 1];
  if (!top) throw new Error('No window open');
  return top;
}

describe('book series window', () => {
  afterEach(() => {
    cleanup();
    resetLayersForTests();
    navigate.mockClear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(['tool', 'chip'] as const)('opens from the %s without leaving the page', async (which) => {
    const { calls } = server(() => booksBody([SECOND, FIRST]));
    const { user } = await openTitleWindow();
    const hash = window.location.hash;

    await user.click(seriesControl(which));

    const series = await screen.findByRole('dialog', { name: 'Mistborn' });
    expect(await within(series).findByText('The Final Empire')).toBeTruthy();
    expect(within(series).getByText('The Well of Ascension')).toBeTruthy();
    expect(window.location.hash).toBe(hash);
    expect(navigate).not.toHaveBeenCalled();
    expect(calls.filter((c) => c.path === '/api/books').map((c) => c.url)).toEqual([
      expect.stringContaining('Mistborn'),
    ]);
  });

  it('lists the series and closes from its own provider', async () => {
    server(() => booksBody([FIRST, SECOND]));
    const registry = createDetailRegistry();
    registry.register(createBookSeriesProvider());
    const { user } = renderWithProviders(
      <Harness providers={registry} start={bookSeriesRef('Mistborn')} />,
    );
    await user.click(screen.getByRole('button', { name: 'Start' }));

    const series = await screen.findByRole('dialog', { name: 'Mistborn' });
    expect(await within(series).findByText('The Final Empire')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Close series' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stacks a title on the series window and closes back one window at a time', async () => {
    server(() => booksBody([FIRST, SECOND]));
    const { user } = await openTitleWindow();
    await user.click(seriesControl('tool'));
    const series = await screen.findByRole('dialog', { name: 'Mistborn' });

    await user.click(
      await within(series).findByRole('button', { name: /The Well of Ascension/ }),
    );
    await waitFor(() => {
      expect(
        within(topWindow()).getByRole('heading', { level: 4, name: 'The Well of Ascension' }),
      ).toBeTruthy();
    });

    window.history.back();
    await waitFor(() => {
      expect(
        screen.queryByRole('heading', { level: 4, name: 'The Well of Ascension' }),
      ).toBeNull();
    });
    expect(screen.getByRole('dialog', { name: 'Mistborn' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Close series' }));
    expect(screen.queryByRole('dialog', { name: 'Mistborn' })).toBeNull();
    expect(
      within(topWindow()).getByRole('heading', { level: 4, name: 'The Final Empire' }),
    ).toBeTruthy();
  });

  it('shows an error with Retry when every lookup fails, then loads on retry', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let failing = true;
    const answer = (ok: unknown) => () => (failing ? errorResponse(500, 'down') : ok);
    const { calls } = stubFetch({
      'GET /api/books': answer(booksBody([FIRST])),
      'GET /api/audiobooks': answer(NO_AUDIOBOOKS),
      'GET /api/requests/books/search': answer(NO_REQUESTABLE),
      'POST /api/library/formats': {
        results: {},
        itemResults: [],
        itemMatches: [[]],
        indexedAt: {},
      },
      'GET /api/requests/books/detail': { viewerRequest: null },
    });
    const { user } = await openTitleWindow();
    await user.click(seriesControl('tool'));

    const series = await screen.findByRole('dialog', { name: 'Mistborn' });
    expect((await within(series).findByRole('alert')).textContent).toContain(
      'Could not load this series.',
    );
    expect(warn).toHaveBeenCalled();

    failing = false;
    await user.click(within(series).getByRole('button', { name: 'Retry' }));

    expect(await within(series).findByText('The Final Empire')).toBeTruthy();
    expect(within(series).queryByRole('alert')).toBeNull();
    expect(calls.filter((c) => c.path === '/api/books')).toHaveLength(2);
  });
});
