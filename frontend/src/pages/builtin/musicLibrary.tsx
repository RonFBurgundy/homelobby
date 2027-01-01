import { Library } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { getDefaultDiscoverSections } from '../../discover/sections';
import { lazyPageView } from '../lazy';
import type { PageContext, PageDef } from '../types';

const MusicLibraryView = lazyPageView('music-library', () =>
  import('../../components/views/MusicLibraryView').then((m) => ({ default: m.MusicLibraryView })),
);

function renderMusicLibrary(ctx: PageContext, hideSearch = false): JSX.Element {
  return <MusicLibraryView csrfToken={ctx.csrfToken} hideSearch={hideSearch} />;
}

export const musicLibraryPage: PageDef = {
  id: 'music-library',
  label: 'Music library',
  description: 'Albums and artists you own',
  group: 'media',
  icon: Library,
  order: 21,
  requiresAnyFeature: [FEATURE_IDS.musicLibrary],
  hiddenFromMenu: true,
  render: (ctx) => renderMusicLibrary(ctx),
};

const releaseSection = getDefaultDiscoverSections().register({
  filterId: 'music',
  id: 'library',
  hasFilters: true,
  label: 'Music library',
  icon: Library,
  order: 20,
  prefersLibrary: true,
  requiresAnyFeature: [FEATURE_IDS.musicLibrary],
  render: (ctx) => renderMusicLibrary(ctx, true),
});
// Hot reload re-runs this module: drop the old entry so registering again does not throw.
import.meta.hot?.dispose(releaseSection);
