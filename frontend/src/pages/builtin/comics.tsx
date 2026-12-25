import { BookOpenText } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { lazyPageView } from '../lazy';
import type { PageDef } from '../types';

const ComicsView = lazyPageView('comics', () =>
  import('../../components/views/ComicsView').then((m) => ({ default: m.ComicsView })),
);

export const comicsPage: PageDef = {
  id: 'comics',
  label: 'Comics',
  description: 'Comics and manga library',
  group: 'media',
  icon: BookOpenText,
  order: 33,
  requiresAnyFeature: [FEATURE_IDS.comics],
  render: (ctx) => <ComicsView userId={ctx.user.id} csrfToken={ctx.csrfToken} />,
};
