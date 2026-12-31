import { Bookmark, Library } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { AudiobookIcon } from '../../components/media/AudiobookIcon';
import { getDefaultDiscoverSections } from '../../discover/sections';
import { lazyPageView } from '../lazy';
import type { PageContext, PageDef } from '../types';

const AudiobooksView = lazyPageView('audiobooks', () =>
  import('../../components/views/AudiobooksView').then((m) => ({ default: m.AudiobooksView })),
);

function renderAudiobooks(
  ctx: PageContext,
  {
    hideSearch = false,
    initialModeOverride,
  }: { readonly hideSearch?: boolean; readonly initialModeOverride?: 'saved' } = {},
): JSX.Element {
  return (
    <AudiobooksView
      // A switch between the two sections must remount, so the opening mode applies.
      key={initialModeOverride ?? 'library'}
      initialModeOverride={initialModeOverride}
      hideSearch={hideSearch}
      availableFeatures={ctx.availableFeatures}
      userId={ctx.user.id}
      csrfToken={ctx.csrfToken}
      isAdmin={ctx.isAdmin}
      onOpenAccount={() => ctx.navigate('account:ereaders')}
    />
  );
}

export const audiobooksPage: PageDef = {
  id: 'audiobooks',
  label: 'Audiobooks',
  description: 'Audiobooks library',
  group: 'media',
  icon: AudiobookIcon,
  order: 31,
  mobile: true,
  requiresAnyFeature: [FEATURE_IDS.audiobooks],
  hiddenFromMenu: true,
  render: (ctx) => renderAudiobooks(ctx),
};

const releaseSections = [
  getDefaultDiscoverSections().register({
    filterId: 'audiobooks',
    id: 'library',
    hasFilters: true,
    label: 'Audiobooks library',
    icon: Library,
    order: 10,
    prefersLibrary: true,
    requiresAnyFeature: [FEATURE_IDS.audiobooks],
    render: (ctx) => renderAudiobooks(ctx, { hideSearch: true }),
  }),
  getDefaultDiscoverSections().register({
    filterId: 'audiobooks',
    id: 'saved',
    hasFilters: true,
    label: 'Saved audiobooks',
    icon: Bookmark,
    order: 20,
    prefersLibrary: true,
    requiresAnyFeature: [FEATURE_IDS.audiobooks],
    render: (ctx) => renderAudiobooks(ctx, { hideSearch: true, initialModeOverride: 'saved' }),
  }),
];
// Hot reload re-runs this module: drop the old entries so registering again does not throw.
import.meta.hot?.dispose(() => releaseSections.forEach((release) => release()));
