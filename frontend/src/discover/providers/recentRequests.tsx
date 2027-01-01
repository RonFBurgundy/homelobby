import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DiscoverLayoutRowPref,
  RecentRequestItem,
  RecentRequestsQuery,
} from '@homelobby/shared';
import { FeedRowFrame, useDensity } from '../../components/ui';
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

const SKELETON_RECENT_COUNT = 8;

export interface FilteredRecentStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function filteredRecentCacheKey(
  userId: number | null,
  domain: string,
  mediaType: string | undefined,
): string {
  const userPart = userId === null ? 'anon' : String(userId);
  return `homelobby:filtered-recent:${userPart}:${domain}${mediaType ? `:${mediaType}` : ''}`;
}

function defaultFilteredRecentStorage(): Pick<FilteredRecentStorage, 'getItem'> | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch (err: unknown) {
    console.warn('Filtered recent cache storage unavailable', err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * Tri-state cache reader for filtered "Recently requested" availability:
 * `'1'` -> `true`, `'0'` -> `false`, missing or unreadable -> `null`.
 */
export function readCachedHasFilteredRecent(
  userId: number | null,
  domain: string | undefined,
  mediaType: string | undefined,
  storage: Pick<FilteredRecentStorage, 'getItem'> | null = defaultFilteredRecentStorage(),
): boolean | null {
  if (domain === undefined || !storage) return null;
  try {
    const raw = storage.getItem(filteredRecentCacheKey(userId, domain, mediaType));
    if (raw === '1') return true;
    if (raw === '0') return false;
    return null;
  } catch (err: unknown) {
    console.warn('Could not read filtered recent cache', err instanceof Error ? err.message : err);
    return null;
  }
}

function writeCachedHasFilteredRecent(
  userId: number | null,
  domain: string,
  mediaType: string | undefined,
  hasItems: boolean,
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      filteredRecentCacheKey(userId, domain, mediaType),
      hasItems ? '1' : '0',
    );
  } catch (err: unknown) {
    console.warn('Could not write filtered recent cache', err instanceof Error ? err.message : err);
  }
}

export function buildRecentRows(
  recentRequests: readonly RecentRequestItem[],
  actions: Pick<UnifiedRowsActions, 'renderRecentRow'>,
): UnifiedRowEntry[] {
  const { renderRecentRow } = actions;
  const entries: UnifiedRowEntry[] = [];

  if (recentRequests.length > 0) {
    entries.push({
      key: 'recently_requested',
      title: 'Recently requested',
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
  /** Refetches the loaded rows in place; what is shown stays until the answer arrives. */
  readonly refresh: () => void;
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
  const [filteredRecentSettled, setFilteredRecentSettled] = useState<boolean>(false);
  const prevReloadTickRef = useRef<number>(reloadTick);
  const compact = useDensity() === 'compact';

  const load = useMemo<DiscoverLoadStep<RecentRequestsResult>>(
    () => ({
      start: (options) => fetchRecentRequests(options?.fresh ? { fresh: true } : {}),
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
  const scopeDomain = filterScope?.domain;
  const scopeMediaType = filterScope?.mediaType;
  const cachedHasFilteredRecent = useMemo(
    () => readCachedHasFilteredRecent(userId, scopeDomain, scopeMediaType),
    [userId, scopeDomain, scopeMediaType, reloadTick],
  );
  const showFilteredRecentRow =
    filteredRecentActive &&
    (filteredRecentRequests.length > 0 || (!filteredRecentSettled && cachedHasFilteredRecent !== false));

  useEffect(() => {
    const isExplicitRefresh = reloadTick !== prevReloadTickRef.current;
    prevReloadTickRef.current = reloadTick;
    if (!filteredRecentActive || scopeDomain === undefined) {
      setFilteredRecentRequests([]);
      setFilteredRecentSettled(false);
      return;
    }
    let cancelled = false;
    setFilteredRecentSettled(false);
    fetchRecentRequests({
      domain: scopeDomain,
      ...(scopeMediaType !== undefined ? { mediaType: scopeMediaType } : {}),
      ...(isExplicitRefresh ? { fresh: true } : {}),
    })
      .then((res) => {
        if (!cancelled) {
          setFilteredRecentRequests(res.items);
          setFilteredRecentSettled(true);
          writeCachedHasFilteredRecent(userId, scopeDomain, scopeMediaType, res.items.length > 0);
        }
      })
      .catch((err: unknown) => {
        console.error('Failed to load filtered recent requests', err);
        if (!cancelled) {
          setFilteredRecentRequests([]);
          setFilteredRecentSettled(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [filteredRecentActive, scopeDomain, scopeMediaType, reloadTick, userId]);

  const scopeKey = filteredRecentActive ? `${scopeDomain ?? ''}:${scopeMediaType ?? ''}` : null;
  const scopeKeyRef = useRef<string | null>(scopeKey);
  scopeKeyRef.current = scopeKey;
  const refreshSeqRef = useRef<number>(0);
  const refresh = useCallback((): void => {
    const seq = ++refreshSeqRef.current;
    const warn = (err: unknown): void => {
      console.warn('[discover] recent requests reload failed', err);
    };
    fetchRecentRequests({ fresh: true }).then((res) => {
      if (refreshSeqRef.current === seq) setRecentRequests(res.items);
    }, warn);
    if (scopeKey === null || scopeDomain === undefined) return;
    fetchRecentRequests({
      domain: scopeDomain,
      ...(scopeMediaType !== undefined ? { mediaType: scopeMediaType } : {}),
      fresh: true,
    }).then((res) => {
      if (refreshSeqRef.current !== seq || scopeKeyRef.current !== scopeKey) return;
      setFilteredRecentRequests(res.items);
      setFilteredRecentSettled(true);
      writeCachedHasFilteredRecent(userId, scopeDomain, scopeMediaType, res.items.length > 0);
    }, warn);
  }, [scopeKey, scopeDomain, scopeMediaType, userId]);

  const renderRecentRow = useCallback(
    (
      items: readonly RecentRequestItem[],
      isFocused: boolean,
      registerRow: RegisterRowRef,
    ): JSX.Element => (
      <FeedRowFrame
        key="recently_requested"
        rowKey="recently_requested"
        title="Recently requested"
        isFocused={isFocused}
        registerRowRef={registerRow}
        cardDensity="poster"
        fullWidth
      >
        {items.length === 0 ? (
          Array.from({ length: SKELETON_RECENT_COUNT }).map((_, idx) => (
            <div
              key={`recent-sk-${idx}`}
              aria-hidden="true"
              className="flex flex-col overflow-hidden rounded-card border border-line-subtle bg-card"
            >
              <div className="aspect-[2/3] w-full animate-pulse bg-elevated" />
              <div className={`flex flex-1 flex-col gap-0.5 ${compact ? 'p-1.5' : 'p-2.5'}`}>
                <div className="text-xs font-semibold leading-snug">
                  <span className="block h-[2.75em] w-4/5 animate-pulse rounded-ctl bg-elevated" />
                </div>
                <div className="text-micro">
                  <span className="block h-[1.35em] w-1/2 animate-pulse rounded-ctl bg-elevated" />
                </div>
              </div>
            </div>
          ))
        ) : (
          <>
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
              label="My requests"
              subtitle="View all requests"
              onClick={() => onNavigate('requests')}
            />
          </>
        )}
      </FeedRowFrame>
    ),
    [compact, onNavigate, openRecentRequest],
  );

  return {
    load,
    recentRequests,
    filteredRecentRequests,
    showFilteredRecentRow,
    refresh,
    renderRecentRow,
  };
}
