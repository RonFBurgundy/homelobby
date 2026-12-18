import { BarChart3 } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import { StatsView } from '../../components/views';
import { useStats } from '../../hooks';
import type { PageContext, PageDef } from '../types';

function StatsPage({ ctx }: { readonly ctx: PageContext }): JSX.Element {
  const state = useStats(true, ctx.user.id);
  return (
    <StatsView
      stats={state.stats}
      loading={state.loading}
      refreshing={state.refreshing}
      error={state.error}
      onRefresh={state.refresh}
    />
  );
}

export const statsPage: PageDef = {
  id: 'stats',
  label: 'Stats',
  description: 'Plex watch history & library stats',
  group: 'homelab',
  icon: BarChart3,
  order: 80,
  requiresAnyFeature: [FEATURE_IDS.stats],
  render: (ctx) => <StatsPage ctx={ctx} />,
};
