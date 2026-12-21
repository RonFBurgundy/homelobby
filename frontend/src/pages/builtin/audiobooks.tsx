import { FEATURE_IDS } from '@homelobby/shared';
import { AudiobookIcon } from '../../components/media';
import { AudiobooksView } from '../../components/views';
import type { PageDef } from '../types';

export const audiobooksPage: PageDef = {
  id: 'audiobooks',
  label: 'Audiobooks',
  description: 'Audiobooks library',
  group: 'media',
  icon: AudiobookIcon,
  order: 31,
  mobile: true,
  requiresAnyFeature: [FEATURE_IDS.audiobooks],
  render: (ctx) => (
    <AudiobooksView
      availableFeatures={ctx.availableFeatures}
      userId={ctx.user.id}
      csrfToken={ctx.csrfToken}
      isAdmin={ctx.isAdmin}
      onOpenAccount={() => ctx.navigate('account:ereaders')}
    />
  ),
};
