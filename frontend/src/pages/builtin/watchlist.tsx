import { Bookmark } from 'lucide-react';
import { FEATURE_IDS, type MediaRequestType } from '@homelobby/shared';
import { getDefaultDiscoverSections } from '../../discover/sections';
import { lazyPageView } from '../lazy';

const WatchlistView = lazyPageView('watchlist', () =>
  import('../../components/views/WatchlistView').then((m) => ({ default: m.WatchlistView })),
);

const TYPES: ReadonlyArray<{ readonly filterId: string; readonly mediaType: MediaRequestType }> = [
  { filterId: 'movies', mediaType: 'movie' },
  { filterId: 'tv', mediaType: 'tv' },
];

// Sections only, no page of its own. The keys remount the view when the media type changes.
const releaseSections = TYPES.map(({ filterId, mediaType }) =>
  getDefaultDiscoverSections().register({
    filterId,
    id: 'watchlist',
    label: 'Watchlist',
    icon: Bookmark,
    order: 10,
    requiresAnyFeature: [FEATURE_IDS.moviesTv],
    render: (ctx) => (
      <WatchlistView
        key={filterId}
        mediaType={mediaType}
        csrfToken={ctx.csrfToken}
        isAdmin={ctx.isAdmin}
        onNavigate={ctx.navigate}
      />
    ),
  }),
);
// Hot reload re-runs this module: drop the old entries so registering again does not throw.
import.meta.hot?.dispose(() => releaseSections.forEach((release) => release()));
