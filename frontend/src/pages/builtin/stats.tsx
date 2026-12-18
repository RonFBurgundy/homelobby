import { useCallback, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import type { UserStatsResponse } from '@homelobby/shared';
import { FEATURE_IDS } from '@homelobby/shared';
import { StatsView } from '../../components/views';
import { useStats } from '../../hooks';
import { createPageMemory } from '../memory';
import type { PageContext, PageDef } from '../types';

const statsMemory = createPageMemory<UserStatsResponse>('stats');

function StatsPage({ ctx }: { readonly ctx: PageContext }): JSX.Element {
  const { pageState } = ctx;
  const [kept] = useState<UserStatsResponse | undefined>(() => statsMemory.read(pageState));
  const onData = useCallback((stats: UserStatsResponse) => statsMemory.write(pageState, stats), [pageState]);
  const state = useStats(true, ctx.user.id, { initial: kept, onData });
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
