import { Activity } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { StatusView } from '../../components/views';
import type { PageDef } from '../types';

export const statusPage: PageDef = {
  id: 'status',
  label: 'Status',
  description: 'Live service health & probes',
  group: 'homelab',
  icon: Activity,
  order: 70,
  requiresAnyFeature: [FEATURE_IDS.status],
  render: ({ status }) => (
    <StatusView
      overview={status.state.overview}
      loading={status.state.loading}
      refreshing={status.state.refreshing}
      error={status.state.error}
      onRefresh={status.state.refreshNow}
    />
  ),
};
