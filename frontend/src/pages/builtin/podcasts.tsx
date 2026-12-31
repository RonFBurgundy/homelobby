import { Bookmark, Library, Podcast } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { getDefaultDiscoverSections } from '../../discover/sections';
import { lazyPageView } from '../lazy';
import type { PageDef } from '../types';

const PodcastsView = lazyPageView('podcasts', () =>
  import('../../components/views/PodcastsView').then((m) => ({ default: m.PodcastsView })),
);

export const podcastsPage: PageDef = {
  id: 'podcasts',
  label: 'Podcasts',
  description: 'Podcast library',
  group: 'media',
  icon: Podcast,
  order: 32,
  requiresAnyFeature: [FEATURE_IDS.podcasts],
  hiddenFromMenu: true,
  render: (ctx) => <PodcastsView userId={ctx.user.id} csrfToken={ctx.csrfToken} />,
};

// The keys make a switch between the two sections remount, so the opening tab applies.
const releaseSections = [
  getDefaultDiscoverSections().register({
    filterId: 'podcasts',
    id: 'library',
    hasFilters: true,
    label: 'Podcasts library',
    icon: Library,
    order: 10,
    prefersLibrary: true,
    requiresAnyFeature: [FEATURE_IDS.podcasts],
    render: (ctx) => (
      <PodcastsView key="library" userId={ctx.user.id} csrfToken={ctx.csrfToken} hideSearch />
    ),
  }),
  getDefaultDiscoverSections().register({
    filterId: 'podcasts',
    id: 'saved',
    hasFilters: true,
    label: 'Saved podcasts',
    icon: Bookmark,
    order: 20,
    prefersLibrary: true,
    requiresAnyFeature: [FEATURE_IDS.podcasts],
    render: (ctx) => (
      <PodcastsView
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
