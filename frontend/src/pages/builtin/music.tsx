import { Music } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { lazyPageView } from '../lazy';
import type { PageContext, PageDef } from '../types';

const TrackseerrRequestsPanel = lazyPageView('music', () =>
  import('../../components/views/requests/TrackseerrRequestsPanel').then((m) => ({
    default: m.TrackseerrRequestsPanel,
  })),
);

function MusicPage({ ctx }: { readonly ctx: PageContext }): JSX.Element {
  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <TrackseerrRequestsPanel
        active
        isAdmin={ctx.isAdmin}
        csrfToken={ctx.csrfToken}
        userId={ctx.user.id}
        onOpenAccount={() => ctx.navigate('account:music')}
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
  render: (ctx) => <MusicPage ctx={ctx} />,
};
