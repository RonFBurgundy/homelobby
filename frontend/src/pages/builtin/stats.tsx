import { useCallback, useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import type { UserStatsResponse } from '@homelobby/shared';
import { FEATURE_IDS } from '@homelobby/shared';
import {
  useActivity,
  useActivityUsers,
  useSetup,
  useStats,
  type ActivityFilters,
} from '../../hooks';
import type { ActivityScope, StatsTarget } from '../../services';
import { lazyPageView } from '../lazy';
import { createPageMemory } from '../memory';
import type { PageContext, PageDef } from '../types';

const StatsView = lazyPageView('stats', () =>
  import('../../components/views/StatsView').then((m) => ({ default: m.StatsView })),
);

const statsMemory = createPageMemory<UserStatsResponse>('stats');
const viewingMemory = createPageMemory<'server' | number>('stats:viewing');
const EMPTY_FILTERS: ActivityFilters = {};

export function resolveViewingTarget(
  isAdmin: boolean,
  viewing: 'server' | number,
  selfUserId: number,
): StatsTarget {
  if (!isAdmin || viewing === 'server' || viewing === selfUserId) {
    return null;
  }
  return { userId: viewing };
}

export function resolveActivityScope(
  isAdmin: boolean,
  viewing: 'server' | number,
  selfUserId: number,
): ActivityScope {
  if (!isAdmin || viewing === selfUserId) {
    return { kind: 'me' };
  }
  if (viewing === 'server') {
    return { kind: 'server' };
  }
  return { kind: 'user', userId: viewing };
}

function StatsPage({ ctx }: { readonly ctx: PageContext }): JSX.Element {
  const { pageState } = ctx;
  const statsAvailable = ctx.availableFeatures.has(FEATURE_IDS.stats);
  const [viewing, setViewing] = useState<'server' | number>(() =>
    ctx.isAdmin ? (viewingMemory.read(pageState) ?? 'server') : ctx.user.id,
  );
  const effectiveViewing: 'server' | number = ctx.isAdmin ? viewing : ctx.user.id;
  const [filters, setFilters] = useState<ActivityFilters>({});

  const target = useMemo(
    () => resolveViewingTarget(ctx.isAdmin, effectiveViewing, ctx.user.id),
    [ctx.isAdmin, effectiveViewing, ctx.user.id],
  );
  const activityScope = useMemo(
    () => resolveActivityScope(ctx.isAdmin, effectiveViewing, ctx.user.id),
    [ctx.isAdmin, effectiveViewing, ctx.user.id],
  );

  const [kept] = useState<UserStatsResponse | undefined>(() => statsMemory.read(pageState));
  const onData = useCallback(
    (stats: UserStatsResponse) => statsMemory.write(pageState, stats),
    [pageState],
  );

  const statsState = useStats(statsAvailable && effectiveViewing !== 'server', ctx.user.id, {
    target,
    initial: target === null ? kept : undefined,
    onData: target === null ? onData : undefined,
  });
  const usersState = useActivityUsers(ctx.isAdmin);
  const activityState = useActivity(activityScope, filters);
  const summaryState = useActivity(activityScope, EMPTY_FILTERS);
  const setupState = useSetup(activityScope);

  const handleViewingChange = useCallback(
    (next: 'server' | number) => {
      if (!ctx.isAdmin) {
        return;
      }
      if (next !== viewing) {
        setFilters({});
      }
      setViewing(next);
      viewingMemory.write(pageState, next);
    },
    [ctx.isAdmin, pageState, viewing],
  );

  const serviceNames = useMemo(() => {
    const map = new Map<string, string>();
    const services = ctx.status.state.overview?.services;
    if (services) {
      for (const service of services) {
        map.set(service.slug, service.name);
      }
    }
    return map;
  }, [ctx.status.state.overview]);

  return (
    <StatsView
      stats={statsState.stats}
      loading={statsState.loading}
      refreshing={statsState.refreshing}
      error={statsState.error}
      onRefresh={statsState.refresh}
      isAdmin={ctx.isAdmin}
      statsAvailable={statsAvailable}
      viewing={effectiveViewing}
      users={usersState.users}
      onViewingChange={handleViewingChange}
      activity={activityState}
      summary={summaryState}
      setup={setupState}
      filters={filters}
      onFiltersChange={setFilters}
      target={target}
      serviceNames={serviceNames}
      onNavigate={ctx.navigate}
    />
  );
}

export const statsPage: PageDef = {
  id: 'stats',
  label: 'Stats',
  description: 'Watch history, requests, downloads and more',
  group: 'homelab',
  icon: BarChart3,
  order: 80,
  render: (ctx) => <StatsPage ctx={ctx} />,
};
