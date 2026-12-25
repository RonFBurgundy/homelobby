import { Podcast } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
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
  render: (ctx) => <PodcastsView userId={ctx.user.id} csrfToken={ctx.csrfToken} />,
};
