import { AlertTriangle } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { IssuesView } from '../../components/views';
import type { PageDef } from '../types';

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
