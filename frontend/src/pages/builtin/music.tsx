import { Bookmark, ListMusic, Music } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { registerSavedFavouritesRows } from '../../components/music/savedFavouritesRows';
import { getDefaultDiscoverSections } from '../../discover/sections';
import { lazyPageView } from '../lazy';
import type { PageContext, PageDef } from '../types';

const TrackseerrRequestsPanel = lazyPageView('music', () =>
  import('../../components/views/requests/TrackseerrRequestsPanel').then((m) => ({
    default: m.TrackseerrRequestsPanel,
  })),
);

const MusicSavedView = lazyPageView('music', () =>
  import('../../components/music/MusicSavedView').then((m) => ({ default: m.MusicSavedView })),
);

function MusicPage({
  ctx,
  tabs,
}: {
  readonly ctx: PageContext;
  readonly tabs?: ReadonlyArray<'playlists' | 'mixes' | 'concerts'>;
}): JSX.Element {
  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <TrackseerrRequestsPanel
        active
        isAdmin={ctx.isAdmin}
        csrfToken={ctx.csrfToken}
        userId={ctx.user.id}
        onOpenAccount={() => ctx.navigate('account:music')}
        {...(tabs ? { tabs } : {})}
      />
    </div>
  );
}

export const musicPage: PageDef = {
  id: 'music',
  label: 'Music',
  description: 'Playlists & concerts',
  group: 'media',
  icon: Music,
  order: 20,
  mobile: true,
  requiresAnyFeature: [FEATURE_IDS.music],
  hiddenFromMenu: true,
  render: (ctx) => <MusicPage ctx={ctx} />,
};

const releaseSection = getDefaultDiscoverSections().register({
  filterId: 'music',
  id: 'playlists',
  label: 'Playlists & mixes',
  icon: ListMusic,
  order: 10,
  requiresAnyFeature: [FEATURE_IDS.music],
  render: (ctx) => <MusicPage ctx={ctx} tabs={['playlists', 'mixes']} />,
});
const releaseSavedSection = getDefaultDiscoverSections().register({
  filterId: 'music',
  id: 'saved',
  label: 'Saved music',
  icon: Bookmark,
  order: 15,
  requiresAnyFeature: [FEATURE_IDS.music],
  render: (ctx) => <MusicSavedView ctx={ctx} />,
});
const releaseSavedRows = registerSavedFavouritesRows();
// Hot reload re-runs this module: drop the old entries so registering again does not throw.
import.meta.hot?.dispose(() => {
  releaseSection();
  releaseSavedSection();
  releaseSavedRows();
});
