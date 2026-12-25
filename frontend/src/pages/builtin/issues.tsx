import { AlertTriangle } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { lazyPageView } from '../lazy';
import type { PageDef } from '../types';

const IssuesView = lazyPageView('issues', () =>
  import('../../components/views/IssuesView').then((m) => ({ default: m.IssuesView })),
);

export const issuesPage: PageDef = {
  id: 'issues',
  label: 'Issues',
  description: 'Report & track media issues',
  group: 'media',
  icon: AlertTriangle,
  order: 50,
  usesDiscoverFeatures: true,
  requiresAnyFeature: [FEATURE_IDS.issues],
  render: (ctx) => (
    <IssuesView active isAdmin={ctx.isAdmin} csrfToken={ctx.csrfToken} userId={ctx.user.id} />
  ),
};
