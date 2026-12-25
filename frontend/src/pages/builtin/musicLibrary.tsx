import { Library } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { MusicLibraryView } from '../../components/views';
import type { PageDef } from '../types';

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
