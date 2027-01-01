import { Bookmark, BookOpenText, Library } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { getDefaultDiscoverSections } from '../../discover/sections';
import { lazyPageView } from '../lazy';
import type { PageDef } from '../types';

const ComicsView = lazyPageView('comics', () =>
  import('../../components/views/ComicsView').then((m) => ({ default: m.ComicsView })),
);

export const comicsPage: PageDef = {
  id: 'comics',
  label: 'Comics',
  description: 'Comics and manga library',
  group: 'media',
  icon: BookOpenText,
  order: 33,
  requiresAnyFeature: [FEATURE_IDS.comics],
  hiddenFromMenu: true,
  render: (ctx) => <ComicsView userId={ctx.user.id} csrfToken={ctx.csrfToken} />,
};

// The keys make a switch between the two sections remount, so the opening tab applies.
const releaseSections = [
  getDefaultDiscoverSections().register({
    filterId: 'comics',
    id: 'library',
    hasFilters: true,
    label: 'Comics library',
    icon: Library,
    order: 10,
    prefersLibrary: true,
    requiresAnyFeature: [FEATURE_IDS.comics],
    render: (ctx) => (
      <ComicsView key="library" userId={ctx.user.id} csrfToken={ctx.csrfToken} hideSearch />
    ),
  }),
  getDefaultDiscoverSections().register({
    filterId: 'comics',
    id: 'saved',
    hasFilters: true,
    label: 'Saved comics',
    icon: Bookmark,
    order: 20,
    prefersLibrary: true,
    requiresAnyFeature: [FEATURE_IDS.comics],
    render: (ctx) => (
      <ComicsView
        key="saved"
        userId={ctx.user.id}
        csrfToken={ctx.csrfToken}
        initialTab="saved"
        hideSearch
      />
    ),
  }),
];
// Hot reload re-runs this module: drop the old entries so registering again does not throw.
import.meta.hot?.dispose(() => releaseSections.forEach((release) => release()));
