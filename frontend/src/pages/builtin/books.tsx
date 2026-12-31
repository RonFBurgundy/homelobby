import { useCallback, useState } from 'react';
import { Bookmark, BookOpen, Library } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { getDefaultDiscoverSections } from '../../discover/sections';
import { useBooks, type BooksSnapshot, type BooksTabMode } from '../../hooks/useBooks';
import { lazyPageView } from '../lazy';
import { createPageMemory } from '../memory';
import type { PageContext, PageDef } from '../types';

const BooksView = lazyPageView('books', () =>
  import('../../components/views/BooksView').then((m) => ({ default: m.BooksView })),
);

const booksMemory = createPageMemory<BooksSnapshot>('books');
// Kept apart so a visit to Saved does not leave the library opening on Saved too.
const savedBooksMemory = createPageMemory<BooksSnapshot>('books-saved');

function BooksPage({
  ctx,
  initialModeOverride,
  hideSearch = false,
}: {
  readonly ctx: PageContext;
  /** Feed or tab to open on, whatever the page memory kept. */
  readonly initialModeOverride?: BooksTabMode;
  /** Set inside Discover, where the one search bar does the searching. */
  readonly hideSearch?: boolean;
}): JSX.Element {
  const { pageState } = ctx;
  // Read once at mount: the chosen feed, search text and the last data come back with the page.
  const [memory] = useState(() => (initialModeOverride === 'saved' ? savedBooksMemory : booksMemory));
  const [kept] = useState<BooksSnapshot | undefined>(() => memory.read(pageState));
  const onData = useCallback(
    (snapshot: BooksSnapshot) => memory.write(pageState, snapshot),
    [memory, pageState],
  );
  const state = useBooks(true, ctx.csrfToken, ctx.user.id, {
    loadBooks: ctx.availableFeatures.has(FEATURE_IDS.books),
    loadEreaders: ctx.availableFeatures.has(FEATURE_IDS.ereaderDelivery),
    featureKey: ctx.featureKey,
    initialMode: initialModeOverride ?? kept?.mode,
    // A query kept from the standalone page would filter a page with no box to clear it.
    initialQuery: hideSearch ? '' : kept?.query,
    initial: kept,
    onData,
  });
  return (
    <BooksView
      state={state}
      hideSearch={hideSearch}
      availableFeatures={ctx.availableFeatures}
      isAdmin={ctx.isAdmin}
      csrfToken={ctx.csrfToken}
      userId={ctx.user.id}
      onOpenAccount={() => ctx.navigate('account:ereaders')}
    />
  );
}

export const booksPage: PageDef = {
  id: 'books',
  label: 'Books',
  description: 'eBooks library',
  group: 'media',
  icon: BookOpen,
  order: 30,
  mobile: true,
  requiresAnyFeature: [FEATURE_IDS.books],
  hiddenFromMenu: true,
  render: (ctx) => <BooksPage ctx={ctx} />,
};

// The keys make a switch between the two sections remount, so the opening mode applies.
const releaseSections = [
  getDefaultDiscoverSections().register({
    filterId: 'books',
    id: 'library',
    hasFilters: true,
    label: 'Books library',
    icon: Library,
    order: 10,
    prefersLibrary: true,
    requiresAnyFeature: [FEATURE_IDS.books],
    render: (ctx) => <BooksPage key="library" ctx={ctx} hideSearch />,
  }),
  getDefaultDiscoverSections().register({
    filterId: 'books',
    id: 'saved',
    hasFilters: true,
    label: 'Saved books',
    icon: Bookmark,
    order: 20,
    prefersLibrary: true,
    requiresAnyFeature: [FEATURE_IDS.books],
    render: (ctx) => <BooksPage key="saved" ctx={ctx} initialModeOverride="saved" hideSearch />,
  }),
];
// Hot reload re-runs this module: drop the old entries so registering again does not throw.
import.meta.hot?.dispose(() => releaseSections.forEach((release) => release()));
