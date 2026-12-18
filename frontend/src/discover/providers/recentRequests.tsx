import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  DiscoverLayoutRowPref,
  RecentRequestItem,
  RecentRequestsQuery,
} from '@homelobby/shared';
import { FeedRowFrame } from '../../components/ui';
import { SeeMoreCard } from '../../components/media';
import { RecentRequestCard } from '../../components/views/RecentRequestCard';
import { isRecentRowHidden } from '../../components/views/recentRequestScope';
import { fetchRecentRequests } from '../../services/accountApi';
import type {
  DiscoverLoadStep,
  RegisterRowRef,
  UnifiedRowEntry,
  UnifiedRowsActions,
} from './types';

type RecentRequestsResult = Awaited<ReturnType<typeof fetchRecentRequests>>;

export function buildRecentRows(
  recentRequests: readonly RecentRequestItem[],
  actions: Pick<UnifiedRowsActions, 'renderRecentRow'>,
): UnifiedRowEntry[] {
  const { renderRecentRow } = actions;
  const entries: UnifiedRowEntry[] = [];

  if (recentRequests.length > 0) {
    entries.push({
      key: 'recently_requested',
      title: 'Recently Requested',
      render: (isFocused, registerRow) => (
        renderRecentRow(recentRequests, isFocused, registerRow)
      ),
    });
  }

  return entries;
}

export interface UseRecentRequestsRowOptions {
  readonly active: boolean;
  readonly userId: number | null;
  /** Server-side scope of the active filter's own recent row; null for the unified feed. */
  readonly filterScope: RecentRequestsQuery | null;
  readonly reloadTick: number;
  readonly savedLayout: readonly DiscoverLayoutRowPref[];
  readonly onNavigate: (tab: string) => void;
  readonly openRecentRequest: (req: RecentRequestItem) => void;
}

export interface RecentRequestsRowState {
  readonly load: DiscoverLoadStep<RecentRequestsResult>;
  readonly recentRequests: RecentRequestItem[];
  readonly filteredRecentRequests: RecentRequestItem[];
  readonly showFilteredRecentRow: boolean;
  readonly renderRecentRow: (
    items: readonly RecentRequestItem[],
    isFocused: boolean,
    registerRow: RegisterRowRef,
  ) => JSX.Element;
}

export function useRecentRequestsRow({
  active,
  userId,
  filterScope,
  reloadTick,
  savedLayout,
  onNavigate,
  openRecentRequest,
}: UseRecentRequestsRowOptions): RecentRequestsRowState {
  const [recentRequests, setRecentRequests] = useState<RecentRequestItem[]>([]);
  const [filteredRecentRequests, setFilteredRecentRequests] = useState<RecentRequestItem[]>([]);

  const load = useMemo<DiscoverLoadStep<RecentRequestsResult>>(
    () => ({
      start: () => fetchRecentRequests(),
      apply: (recentRes) => {
        if (recentRes.status === 'fulfilled') {
          setRecentRequests(recentRes.value.items);
        } else {
          setRecentRequests([]);
        }
      },
    }),
    [],
  );

  const recentRowHiddenByPref = isRecentRowHidden(savedLayout);
  const filteredRecentActive = filterScope !== null && !recentRowHiddenByPref && active;
  const showFilteredRecentRow = filteredRecentActive && filteredRecentRequests.length > 0;
  const scopeDomain = filterScope?.domain;
  const scopeMediaType = filterScope?.mediaType;

  useEffect(() => {
    if (!filteredRecentActive || scopeDomain === undefined) {
      setFilteredRecentRequests([]);
      return;
    }
    let cancelled = false;
    fetchRecentRequests(
      scopeMediaType !== undefined
        ? { domain: scopeDomain, mediaType: scopeMediaType }
        : { domain: scopeDomain },
    )
      .then((res) => {
        if (!cancelled) {
          setFilteredRecentRequests(res.items);
        }
      })
      .catch((err: unknown) => {
        console.error('Failed to load filtered recent requests', err);
        if (!cancelled) {
          setFilteredRecentRequests([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [filteredRecentActive, scopeDomain, scopeMediaType, reloadTick, userId]);

  const renderRecentRow = useCallback(
    (
      items: readonly RecentRequestItem[],
      isFocused: boolean,
      registerRow: RegisterRowRef,
    ): JSX.Element => (
      <FeedRowFrame
        key="recently_requested"
        rowKey="recently_requested"
        title="Recently Requested"
        isFocused={isFocused}
        registerRowRef={registerRow}
        cardDensity="poster"
        fullWidth
      >
        {items.map((req) => (
          <RecentRequestCard
            key={req.id}
            req={req}
            onNavigate={onNavigate}
            onOpen={openRecentRequest}
          />
        ))}
        <SeeMoreCard
          variant="poster"
          label="My Requests"
          subtitle="View all requests"
          onClick={() => onNavigate('requests')}
        />
      </FeedRowFrame>
    ),
    [onNavigate, openRecentRequest],
  );

  return { load, recentRequests, filteredRecentRequests, showFilteredRecentRow, renderRecentRow };
}
