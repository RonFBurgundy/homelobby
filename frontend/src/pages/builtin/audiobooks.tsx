import { FEATURE_IDS } from '@homelobby/shared';
import { AudiobookIcon } from '../../components/media/AudiobookIcon';
import { lazyPageView } from '../lazy';
import type { PageDef } from '../types';

const AudiobooksView = lazyPageView('audiobooks', () =>
  import('../../components/views/AudiobooksView').then((m) => ({ default: m.AudiobooksView })),
);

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
