import { Library } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { lazyPageView } from '../lazy';
import type { PageDef } from '../types';

const MusicLibraryView = lazyPageView('music-library', () =>
  import('../../components/views/MusicLibraryView').then((m) => ({ default: m.MusicLibraryView })),
);

export const musicLibraryPage: PageDef = {
  id: 'music-library',
  label: 'Music library',
  description: 'Albums and artists you own',
  group: 'media',
  icon: Library,
  order: 21,
  requiresAnyFeature: [FEATURE_IDS.musicLibrary],
  render: (ctx) => <MusicLibraryView csrfToken={ctx.csrfToken} />,
};
