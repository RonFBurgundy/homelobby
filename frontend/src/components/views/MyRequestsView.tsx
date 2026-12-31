import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  FEATURE_IDS,
  REQUEST_STATUS_LABELS,
  type RequestListScope,
  type SeerrRequestRecord,
} from '@homelobby/shared';
import {
  ChevronDown,
  ChevronUp,
  Disc3,
  XCircle,
} from 'lucide-react';
import { PageFrame } from '../layout';
import {
  CANCEL_RECORD_ONLY_NOTE,
  RowActions,
  cancelSuccessMessage,
  requestRowActionTarget,
} from '../../actions';
import {
  DetailHost,
  createDefaultDetailRegistry,
  useDetailHost,
  type DetailOpenExtras,
  type DetailRef,
} from '../../detail';
import { PartialCancelError, partialCancelMessage, withBookCoverSize } from '../../services';
import {
  groupRequestItems,
  summarizeRequestStatuses,
  type RequestGroupView,
} from './requests/requestGroups';
import {
  MAX_FOCUS_EXTRA_PAGES,
  anySourceHasMore,
  nextFocusSearchAction,
  oldestSortTime,
  sourcesToAdvance,
  visibleHorizon,
} from './requests/requestPaging';
import { SeerrSeasonEditor } from './requests/SeerrSeasonEditor';
import {
  ALL_FILTER,
  buildFilterChips,
  buildRequestCursors,
  getDefaultRequestUiRegistry,
  domainPresentation,
  hasInFlightItems,
  mergeRequestItems,
  type RequestUiContext,
  type RequestUiRegistry,
  type RequestUiSource,
  type SeasonEditTarget,
  type UnifiedRequestItem,
} from '../../requests';
import {
  ConfirmButton,
  ListRow,
  NoMatches,
  SearchField,
  StatusChip,
  ToolButton,
  ToolTray,
  ViewOptionsGroup,
  ViewOptionsPills,
  ViewToolbar,
  toneForRequestStatus,
  useToast,
} from '../ui';
import { formatDate, keepInView, matchesQuery } from '../../lib';
import { consumeMyRequestsFocus } from '../../navigation/requestsFocus';

const REQUEST_HIGHLIGHT_MS = 2000;

function formatRequestMeta(createdAt: string, requestedBy?: string | null, showRequester?: boolean): string {
  const date = formatDate(createdAt);
  if (showRequester && requestedBy && requestedBy.trim().length > 0) {
    return `Requested by ${requestedBy} · ${date}`;
  }
  return `Requested ${date}`;
}

/** Scrolls `row` into view inside `container` without scrolling the window. */
function scrollRowIntoContainer(
  container: HTMLDivElement | null,
  row: HTMLLIElement,
): void {
  if (container && typeof container.getBoundingClientRect === 'function') {
    const containerRect = container.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const above = rowRect.top < containerRect.top;
    const below = rowRect.bottom > containerRect.bottom;
    if (above || below) {
      const targetOffset =
        rowRect.top - containerRect.top + container.scrollTop - containerRect.height / 3;
      container.scrollTop = Math.max(0, targetOffset);
    }
    return;
  }
  if (typeof row.scrollIntoView === 'function') {
    row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

export type { SeasonEditTarget, UnifiedRequestItem };

export interface MyRequestsViewProps {
  readonly active: boolean;
  readonly csrfToken: string | null;
  readonly userId: number | null;
  readonly isAdmin?: boolean;
  /**
   * Features the server reports as available. Adapters that need an unavailable feature are
   * left out, and Report issue needs `issues`. Key the view by this set: hooks run per adapter.
   */
  readonly availableFeatures: ReadonlySet<string>;
  readonly onNavigate?: (tab: string) => void;
  /** Request source adapters. Static for the lifetime of the view (hooks run per adapter). */
  readonly registry?: RequestUiRegistry;
}


export interface RequestListRowProps {
  readonly item: UnifiedRequestItem;
  readonly canReport: boolean;
  readonly cancelling: boolean;
  readonly csrfToken?: string | null;
  readonly editingKey?: string | null;
  readonly onToggleEdit?: (key: string) => void;
  readonly onSeasonsSaved?: (record: SeerrRequestRecord) => void;
  readonly onOpenDetail?: (ref: DetailRef, extras?: DetailOpenExtras) => void;
  readonly showRequester?: boolean;
  readonly highlighted?: boolean;
  readonly rowRef?: (el: HTMLLIElement | null) => void;
}

export function RequestListRow({
  item,
  canReport,
  cancelling,
  csrfToken = null,
  editingKey = null,
  onToggleEdit,
  onSeasonsSaved,
  onOpenDetail,
  showRequester = false,
  highlighted = false,
  rowRef,
}: RequestListRowProps): JSX.Element {
  const { issueTarget } = item;
  const PlaceholderIcon = item.icon ?? domainPresentation(item.domain).icon;
  const download = item.download ?? null;
  const listCoverUrl = withBookCoverSize(item.coverUrl, 'thumb');
  const media = listCoverUrl ? (
    <img
      src={listCoverUrl}
      alt={item.title}
      width={40}
      height={56}
      loading="lazy"
      decoding="async"
      className="h-14 w-10 shrink-0 rounded-ctl border border-line object-cover"
    />
  ) : (
    <div
      aria-hidden="true"
      className="flex h-14 w-10 shrink-0 items-center justify-center rounded-ctl border border-line bg-elevated text-amber"
    >
      <PlaceholderIcon className="h-4 w-4" />
    </div>
  );
  const { seasonEdit } = item;
  const showEdit = seasonEdit != null && onToggleEdit !== undefined;
  const editing = showEdit && editingKey === item.key;
  const editorId = `season-editor-${item.key}`;

  const { existingRequest } = item;
  const openRowDetail = onOpenDetail
    ? (ref: DetailRef) => onOpenDetail(ref, existingRequest ? { existingRequest } : undefined)
    : undefined;

  const rowActionTarget = item.buildRowActionTarget
    ? item.buildRowActionTarget({
        cancelling,
        editing,
        ...(onToggleEdit ? { onToggleEdit: () => onToggleEdit(item.key) } : {}),
        ...(openRowDetail ? { onOpenDetail: openRowDetail } : {}),
      })
    : null;

  const target =
    rowActionTarget ??
    requestRowActionTarget({
      integration: item.adapterId ?? item.domain,
      id: item.key,
      title: item.title,
      subtitle: item.subtitle,
      detailRef: item.detailRef ?? null,
      ...(openRowDetail ? { onOpenDetail: openRowDetail } : {}),
      canReport,
      issueTarget,
      canCancel: item.canCancel,
      cancelRemovesRecordOnly: item.cancelRemovesRecordOnly ?? false,
      cancelling,
      onCancel: () => item.onCancel(),
      editing,
      ...(showEdit ? { onToggleEdit: () => onToggleEdit(item.key) } : {}),
    });
  const tools = <RowActions target={target} csrfToken={csrfToken} />;
  return (
    <li ref={rowRef} data-request-key={item.key} data-highlighted={highlighted ? 'true' : undefined}>
      <ListRow
        as="div"
        wrapTitle
        className={highlighted ? 'ring-2 ring-amber border-amber transition-colors' : undefined}
        media={media}
        tag={<StatusChip tone="neutral" label={item.domainLabel} />}
        title={item.title}
        subtitle={item.subtitle}
        meta={
          download ? (
            <span className="flex flex-col gap-1">
              <span>{formatRequestMeta(item.createdAt, item.requestedBy, showRequester)}</span>
              <span className="flex items-center gap-2">
                {download.tone === 'info' && (
                  <span
                    role="progressbar"
                    aria-label="Download progress"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={download.percent ?? undefined}
                    aria-valuetext={download.metaText}
                    className="block h-1 w-24 overflow-hidden rounded-hair bg-line-subtle"
                  >
                    <span
                      className="block h-full bg-amber"
                      style={{ width: `${download.percent ?? 0}%` }}
                    />
                  </span>
                )}
                <span>{download.metaText}</span>
              </span>
            </span>
          ) : (
            formatRequestMeta(item.createdAt, item.requestedBy, showRequester)
          )
        }
        status={
          download ? (
            <StatusChip tone={download.tone} label={download.label} />
          ) : (
            <StatusChip tone={toneForRequestStatus(item.status)} label={REQUEST_STATUS_LABELS[item.status]} />
          )
        }
        tools={tools}
      >
        {editing && seasonEdit != null ? (
          <div id={editorId}>
            <SeerrSeasonEditor
              requestId={seasonEdit.requestId}
              mediaId={seasonEdit.mediaId}
              current={seasonEdit.seasons}
              csrfToken={csrfToken}
              onSaved={(record) => {
                onSeasonsSaved?.(record);
                onToggleEdit(item.key);
              }}
              onClose={() => onToggleEdit(item.key)}
            />
          </div>
        ) : null}
      </ListRow>
    </li>
  );
}

export interface RequestGroupRowProps {
  readonly group: RequestGroupView<UnifiedRequestItem>;
  readonly expanded: boolean;
  readonly canReport: boolean;
  readonly cancellingKey: string | null;
  readonly bulkCancelling: boolean;
  readonly onToggle: (groupId: string) => void;
  readonly csrfToken?: string | null;
  readonly onOpenDetail?: (ref: DetailRef, extras?: DetailOpenExtras) => void;
  readonly onCancelPending: (group: RequestGroupView<UnifiedRequestItem>) => void | Promise<void>;
  readonly showRequester?: boolean;
  readonly highlighted?: boolean;
  readonly rowRef?: (el: HTMLLIElement | null) => void;
}

export function RequestGroupRow({
  group,
  expanded,
  canReport,
  cancellingKey,
  bulkCancelling,
  onToggle,
  csrfToken = null,
  onOpenDetail,
  onCancelPending,
  showRequester = false,
  highlighted = false,
  rowRef,
}: RequestGroupRowProps): JSX.Element {
  const newest = group.items[0];
  const count = group.items.length;
  const aggregate = summarizeRequestStatuses(group.items.map((i) => i.status));
  const cancellable = group.items.filter((i) => i.canCancel);
  const cancelLabel = cancellable.every((i) => i.status === 'pending')
    ? 'Cancel pending'
    : 'Cancel requests';
  const cancelNote = cancellable.some((i) => i.cancelRemovesRecordOnly)
    ? CANCEL_RECORD_ONLY_NOTE
    : null;
  const cancelNoteId = useId();
  const listId = `request-group-${group.id.replace(/[^A-Za-z0-9_-]/g, '_')}`;
  const groupCoverUrl = withBookCoverSize(newest?.coverUrl, 'thumb');
  const media = groupCoverUrl ? (
    <img
      src={groupCoverUrl}
      alt={group.label ?? 'Request group cover'}
      width={40}
      height={56}
      loading="lazy"
      decoding="async"
      className="h-14 w-10 shrink-0 rounded-ctl border border-line object-cover"
    />
  ) : (
    <div className="flex h-14 w-10 shrink-0 items-center justify-center rounded-ctl border border-line bg-elevated text-amber">
      <Disc3 className="h-4 w-4" aria-hidden="true" />
    </div>
  );
  return (
    <li
      ref={rowRef}
      data-request-key={`group-${group.id}`}
      data-highlighted={highlighted ? 'true' : undefined}
    >
      <ListRow
        as="div"
        wrapTitle
        className={highlighted ? 'ring-2 ring-amber border-amber transition-colors' : undefined}
        media={media}
        tag={<StatusChip tone="neutral" label={group.kind === 'playlist' ? 'Playlist' : 'Batch'} />}
        title={group.label ?? `${count} tracks`}
        subtitle={aggregate.summary}
        meta={
          newest ? formatRequestMeta(newest.createdAt, newest.requestedBy, showRequester) : undefined
        }
        status={<StatusChip tone={toneForRequestStatus(aggregate.status)} label={REQUEST_STATUS_LABELS[aggregate.status]} />}
        tools={
          <ToolTray>
            <ToolButton
              icon={expanded ? <ChevronUp /> : <ChevronDown />}
              label={expanded ? 'Hide' : `Show ${count}`}
              ariaExpanded={expanded}
              ariaControls={listId}
              onClick={() => onToggle(group.id)}
            />
            {cancellable.length > 0 && (
              <ConfirmButton
                size="md"
                variant="danger"
                busy={bulkCancelling}
                busyLabel="Cancelling…"
                ariaLabel={cancelLabel}
                {...(cancelNote !== null
                  ? { title: cancelNote, ariaDescribedBy: cancelNoteId }
                  : {})}
                onConfirm={() => onCancelPending(group)}
                className="tape-deck-btn inline-flex items-center gap-1 text-tiny disabled:opacity-50 min-h-[40px] sm:min-h-0 px-2.5 py-1 text-ink-secondary hover:text-status-error"
              >
                <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5" aria-hidden="true">
                  <XCircle className="h-3.5 w-3.5" />
                </span>
                <span className="hidden sm:inline">{cancelLabel}</span>
              </ConfirmButton>
            )}
            {cancellable.length > 0 && cancelNote !== null && (
              <span id={cancelNoteId} className="sr-only">
                {cancelNote}
              </span>
            )}
          </ToolTray>
        }
      >
        {expanded ? (
          <ul id={listId} className="mt-1 space-y-2">
            {group.items.map((item) => (
              <RequestListRow
                key={item.key}
                item={item}
                canReport={canReport}
                cancelling={cancellingKey === item.key}
                csrfToken={csrfToken}
                showRequester={showRequester}
                {...(onOpenDetail ? { onOpenDetail } : {})}
              />
            ))}
          </ul>
        ) : null}
      </ListRow>
    </li>
  );
}

export function MyRequestsView({
  active,
  csrfToken,
  userId,
  isAdmin = false,
  availableFeatures,
  onNavigate,
  registry = getDefaultRequestUiRegistry(),
}: MyRequestsViewProps): JSX.Element {
  const toast = useToast();
  const [filter, setFilter] = useState<string>(ALL_FILTER);
  const [query, setQuery] = useState<string>('');
  const [scope, setScope] = useState<RequestListScope>(isAdmin ? 'all' : 'mine');
  const [cancellingKey, setCancellingKey] = useState<string | null>(null);
  const [cancelledKeys, setCancelledKeys] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(() => new Set<string>());
  const [bulkCancellingId, setBulkCancellingId] = useState<string | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [pendingFocusKey, setPendingFocusKey] = useState<string | null>(null);
  const [highlightedKey, setHighlightedKey] = useState<string | null>(null);
  const [loadGeneration, setLoadGeneration] = useState<number>(0);
  const highlightTimerRef = useRef<number | null>(null);
  const loadGenerationRef = useRef<number>(0);
  const focusMinGenerationRef = useRef<number>(0);
  const focusPagesLoadedRef = useRef<number>(0);
  const detailHost = useDetailHost();

  const mountedRef = useRef(true);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Map<string, HTMLLIElement>>(new Map());
  const lastLoadErrorRef = useRef<string | null>(null);
  // Frozen at mount: the caller keys this view by the feature set, so hook order never changes.
  const [adapters] = useState(() => registry.list(availableFeatures));
  const canReportIssues =
    availableFeatures.has(FEATURE_IDS.issues) && csrfToken !== null && csrfToken !== '';

  const effectiveScope: RequestListScope = isAdmin ? scope : 'mine';
  const showRequester = isAdmin && effectiveScope === 'all';

  useEffect(() => {
    if (!isAdmin) {
      setScope('mine');
    }
  }, [isAdmin]);

  // Refresh-all goes through a ref so loadRequests (and the effects keyed on it) stay stable
  // even though the adapter sources are recreated on every render.
  const sourcesRef = useRef<readonly RequestUiSource[]>([]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
    };
  }, []);

  // Consume a pending "View request" deep-link focus: select its domain tab and schedule highlight.
  useEffect(() => {
    if (!active) return;
    const focus = consumeMyRequestsFocus();
    if (focus === null) return;
    const matchedAdapter = adapters.find((adapter) => adapter.domain === focus.domain);
    setFilter(matchedAdapter ? matchedAdapter.id : ALL_FILTER);
    setQuery('');
    if (focus.scope && isAdmin) {
      setScope(focus.scope);
    }
    if (focus.itemId) {
      focusPagesLoadedRef.current = 0;
      focusMinGenerationRef.current = loadGenerationRef.current + 1;
      setPendingFocusKey(focus.itemId);
    }
  }, [active, adapters, isAdmin]);

  const loadRequests = useCallback(
    async (options?: { readonly silent?: boolean }): Promise<void> => {
      if (options?.silent !== true) {
        setCancelledKeys(new Set());
      }
      await Promise.all(sourcesRef.current.map((source) => source.refresh(options)));
      if (mountedRef.current) {
        setLoadGeneration((g) => {
          const next = g + 1;
          loadGenerationRef.current = next;
          return next;
        });
      }
    },
    [],
  );

  const handleCancel = useCallback(
    async (
      key: string,
      fn: () => Promise<void>,
      removesRecordOnly?: boolean,
    ): Promise<void> => {
      if (!csrfToken) {
        toast.error('Session token missing. Please reload the page.');
        return;
      }
      setCancellingKey(key);
      try {
        await fn();
        if (!mountedRef.current) return;
        setCancelledKeys((prev) => new Set(prev).add(key));
        toast.success(cancelSuccessMessage(removesRecordOnly));
        await loadRequests({ silent: true });
      } catch (err: unknown) {
        if (mountedRef.current) {
          toast.error(err instanceof Error ? err.message : 'Failed to cancel request.');
          if (err instanceof PartialCancelError) await loadRequests({ silent: true });
        }
      } finally {
        if (mountedRef.current) setCancellingKey(null);
      }
    },
    [csrfToken, loadRequests, toast],
  );

  const ctx = useMemo(
    (): RequestUiContext => ({
      userId,
      csrfToken,
      scope: effectiveScope,
      runCancel: handleCancel,
    }),
    [userId, csrfToken, effectiveScope, handleCancel],
  );

  // The registry is static for an app run, so these hooks are called in the same
  // order on every render. Do not swap the registry of a mounted view.
  const sources = adapters.map((adapter) => adapter.useItems(ctx));
  sourcesRef.current = sources;

  const loading = sources.some((source) => source.loading);
  const loadingMore = sources.some((source) => source.loadingMore);
  const loadError =
    sources.length > 0 && sources.every((source) => source.error !== null)
      ? 'Unable to load requests right now.'
      : null;
  const loadMoreError = sources.find((source) => source.loadMoreError !== null)?.loadMoreError ?? null;

  useEffect(() => {
    if (!active || userId === null) return;
    void loadRequests();
  }, [active, userId, effectiveScope, loadRequests]);

  const allItems = mergeRequestItems(sources.map((source) => source.items));

  // Gentle 30s background refresh across all adapters while there are in-flight
  // requests, plus refresh on tab focus.
  const hasInFlightActivity = hasInFlightItems(allItems);

  useEffect(() => {
    if (!active || userId === null) return;

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void loadRequests({ silent: true });
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    if (!hasInFlightActivity) {
      return () => {
        document.removeEventListener('visibilitychange', onVisibility);
      };
    }

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadRequests({ silent: true });
      }
    }, 30_000);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [active, userId, hasInFlightActivity, loadRequests]);

  const filterOptions = useMemo(() => buildFilterChips(adapters), [adapters]);

  // Cursors are scoped to the active filter: a filtered view only
  // waits on its own source, "All" waits on every source that has more.
  const cursors = buildRequestCursors(
    filter,
    adapters.map((adapter, index) => ({
      id: adapter.id,
      hasMore: sources[index]?.hasMore ?? false,
      times: allItems.filter((item) => item.adapterId === adapter.id).map((item) => item.sortTime),
    })),
    oldestSortTime,
  );
  const horizon = visibleHorizon(cursors);

  // Only items at or newer than the horizon are final in the merged order; filter
  // BEFORE grouping so groups hold displayable members only.
  const unified = allItems.filter(
    (item) =>
      !cancelledKeys.has(item.key) &&
      (filter === ALL_FILTER || item.adapterId === filter) &&
      item.sortTime >= horizon,
  );

  useEffect(() => {
    if (loadError && unified.length > 0 && loadError !== lastLoadErrorRef.current) {
      toast.error(loadError);
    }
    lastLoadErrorRef.current = loadError;
  }, [loadError, unified.length, toast]);

  // Groups are matched whole, so a group's cancel never acts on rows the search hid.
  const allEntries = groupRequestItems(unified);
  const matchesItem = (item: UnifiedRequestItem): boolean =>
    matchesQuery(query, [item.title, item.subtitle, item.requestedBy, item.groupLabel]);
  const groupedEntries = allEntries.filter((entry) =>
    entry.type === 'single' ? matchesItem(entry.item) : entry.group.items.some(matchesItem),
  );
  const searching = query.trim() !== '';
  const changeQuery = (next: string): void => {
    setQuery(next);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  };

  const moreAvailable = anySourceHasMore(cursors);
  const advanceable = sourcesToAdvance(cursors).length > 0;

  const handleLoadMore = (): void => {
    const advance = new Set(sourcesToAdvance(cursors));
    adapters.forEach((adapter, index) => {
      if (advance.has(adapter.id)) void sources[index]?.loadMore();
    });
  };
  const handleLoadMoreRef = useRef(handleLoadMore);
  handleLoadMoreRef.current = handleLoadMore;
  const stableLoadMore = useCallback((): void => handleLoadMoreRef.current(), []);

  // Scroll the focused request into view and flash an amber outline for ~2 s once its row renders.
  // If not on the first page, load further pages (up to MAX_FOCUS_EXTRA_PAGES) until found or exhausted.
  useEffect(() => {
    if (pendingFocusKey === null) return;
    const rowEl = rowRefs.current.get(pendingFocusKey);
    const action = nextFocusSearchAction({
      found: rowEl !== undefined,
      loading,
      loadingMore,
      loadGeneration,
      minGeneration: focusMinGenerationRef.current,
      advanceable,
      loadMoreError,
      pagesLoaded: focusPagesLoadedRef.current,
      maxExtraPages: MAX_FOCUS_EXTRA_PAGES,
    });
    if (action === 'wait') return;
    if (action === 'highlight' && rowEl) {
      setPendingFocusKey(null);
      focusPagesLoadedRef.current = 0;
      scrollRowIntoContainer(bodyRef.current, rowEl);
      keepInView(rowEl, () => {
        setHighlightedKey(pendingFocusKey);
      });
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      highlightTimerRef.current = window.setTimeout(() => {
        highlightTimerRef.current = null;
        if (mountedRef.current) {
          setHighlightedKey(null);
        }
      }, REQUEST_HIGHLIGHT_MS);
      return;
    }
    if (action === 'load-more') {
      focusPagesLoadedRef.current += 1;
      stableLoadMore();
      return;
    }
    setPendingFocusKey(null);
    focusPagesLoadedRef.current = 0;
    toast.info('Request not found in the latest requests');
  }, [
    pendingFocusKey,
    groupedEntries.length,
    loading,
    loadingMore,
    loadGeneration,
    advanceable,
    loadMoreError,
    stableLoadMore,
    toast,
  ]);

  // Auto-load the next slice when the sentinel nears the viewport. The effect re-runs
  // after every load so a sentinel that stays visible triggers the following slice.
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !advanceable || loadingMore || loadMoreError !== null) return;
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) stableLoadMore();
      },
      { rootMargin: '400px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [advanceable, loadingMore, loadMoreError, stableLoadMore, unified.length]);

  const setRowRef = useCallback((key: string, el: HTMLLIElement | null): void => {
    if (el) rowRefs.current.set(key, el);
    else rowRefs.current.delete(key);
  }, []);

  const toggleEdit = useCallback((key: string): void => {
    keepInView(rowRefs.current.get(key) ?? null, () => {
      setEditingKey((prev) => (prev === key ? null : key));
    });
  }, []);

  const toggleGroup = useCallback((groupId: string): void => {
    keepInView(rowRefs.current.get(`group-${groupId}`) ?? null, () => {
      setExpandedGroups((prev) => {
        const next = new Set(prev);
        if (next.has(groupId)) next.delete(groupId);
        else next.add(groupId);
        return next;
      });
    });
  }, []);

  const detailRegistry = useMemo(
    () =>
      createDefaultDetailRegistry({
        onChanged: () => {
          void loadRequests({ silent: true });
        },
      }),
    [loadRequests],
  );

  const executeCancelPendingInGroup = useCallback(
    async (group: RequestGroupView<UnifiedRequestItem>): Promise<void> => {
      const targets = group.items.filter((i) => i.canCancel);
      if (targets.length === 0) {
        return;
      }
      if (!csrfToken) {
        toast.error('Session token missing. Please reload the page.');
        return;
      }
      setBulkCancellingId(group.id);
      const failures: string[] = [];
      const cancelled: string[] = [];
      // Counts from members that were themselves grouped and only partly cancelled.
      const partial = { cancelled: 0, skipped: 0, failed: 0 };
      for (const target of targets) {
        try {
          await (target.cancelRequest ?? target.onCancel)();
          cancelled.push(target.key);
        } catch (err: unknown) {
          if (err instanceof PartialCancelError) {
            partial.cancelled += err.summary.cancelled;
            partial.skipped += err.summary.skipped;
            partial.failed += err.summary.failed;
          } else {
            failures.push(err instanceof Error ? err.message : 'Failed to cancel request.');
          }
        }
      }
      if (mountedRef.current && cancelled.length > 0) {
        setCancelledKeys((prev) => {
          const next = new Set(prev);
          for (const key of cancelled) next.add(key);
          return next;
        });
      }
      try {
        await loadRequests({ silent: true });
      } finally {
        if (mountedRef.current) {
          if (failures.length > 0 || partial.failed > 0) {
            const counts = partialCancelMessage({
              cancelled: cancelled.length + partial.cancelled,
              skipped: partial.skipped,
              failed: failures.length + partial.failed,
            });
            const reasons = [...new Set(failures)].join('; ');
            toast.error(reasons === '' ? counts : `${counts}: ${reasons}`);
          } else {
            const verb = targets.every((t) => t.cancelRemovesRecordOnly) ? 'Removed' : 'Cancelled';
            toast.success(
              `${verb} ${targets.length} ${targets.length === 1 ? 'request' : 'requests'}.`,
            );
          }
          setBulkCancellingId(null);
        }
      }
    },
    [csrfToken, loadRequests, toast],
  );

  const nav = (
    <ViewToolbar
      fill
      right={
        <SearchField
          name="requestSearch"
          label="Search requests"
          placeholder="Search requests…"
          value={query}
          onChange={changeQuery}
        />
      }
      filtersActiveCount={
        (filter !== ALL_FILTER ? 1 : 0) + (isAdmin && effectiveScope !== 'all' ? 1 : 0)
      }
      filters={
        <>
          <ViewOptionsGroup title="Show">
            <ViewOptionsPills
              items={filterOptions.map((opt) => ({ id: opt.id, label: opt.label }))}
              activeId={filter}
              onSelect={(id) => {
                setFilter(id);
                if (bodyRef.current) bodyRef.current.scrollTop = 0;
              }}
              ariaLabel="Filter requests by domain"
            />
          </ViewOptionsGroup>
          {isAdmin && (
            <ViewOptionsGroup title="Requested by">
              <ViewOptionsPills
                items={[
                  { id: 'all', label: 'Everyone' },
                  { id: 'mine', label: 'Mine' },
                ]}
                activeId={effectiveScope}
                onSelect={(id) => {
                  if (id === 'all' || id === 'mine') {
                    setScope(id);
                    setEditingKey(null);
                    if (bodyRef.current) bodyRef.current.scrollTop = 0;
                  }
                }}
                ariaLabel="Filter requests by owner"
              />
            </ViewOptionsGroup>
          )}
        </>
      }
      onRefresh={() => void loadRequests(unified.length > 0 ? { silent: true } : undefined)}
      refreshing={loading}
      refreshLabel="Refresh requests"
      className="pt-2"
    />
  );

  return (
    <PageFrame nav={nav} bodyRef={bodyRef} ariaLabel={isAdmin ? 'Requests' : 'My requests'}>
      <div className="space-y-4 pb-6">
        {loadError && unified.length === 0 && (
          <div
            role="alert"
            className="rounded-card border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
          >
            {loadError}
          </div>
        )}

        {loading && unified.length === 0 ? (
          <div
            aria-busy="true"
            aria-label="Loading your requests"
            className="min-h-[18rem] space-y-2"
          >
            <div className="h-20 animate-pulse rounded-card border border-line-subtle bg-card" />
            <div className="h-20 animate-pulse rounded-card border border-line-subtle bg-card" />
            <div className="h-20 animate-pulse rounded-card border border-line-subtle bg-card" />
          </div>
        ) : searching && groupedEntries.length === 0 ? (
          <NoMatches onClear={() => changeQuery('')} />
        ) : unified.length === 0 && !moreAvailable ? (
          <div className="rounded-card border border-line-subtle bg-card p-6 text-center">
            <p className="text-sm font-medium text-ink">No requests found</p>
            <p className="mt-1 text-xs text-ink-secondary">
              Request movies, TV shows, music, or books from Discover to track them here.
            </p>
            {onNavigate && (
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('requests')}
                  className="tape-deck-btn px-3 py-1.5 text-xs text-ink"
                >
                  Discover Movies, TV &amp; Music
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('books')}
                  className="tape-deck-btn px-3 py-1.5 text-xs text-ink"
                >
                  Browse books
                </button>
              </div>
            )}
          </div>
        ) : (
          <ul className="space-y-2">
            {groupedEntries.map((entry) =>
              entry.type === 'single' ? (
                <RequestListRow
                  key={entry.item.key}
                  item={entry.item}
                  canReport={canReportIssues}
                  cancelling={cancellingKey === entry.item.key}
                  csrfToken={csrfToken}
                  editingKey={editingKey}
                  onToggleEdit={toggleEdit}
                  onSeasonsSaved={(record) => entry.item.onSeasonsSaved?.(record)}
                  onOpenDetail={(ref, extras) => detailHost.openDetail(ref, extras)}
                  showRequester={showRequester}
                  highlighted={highlightedKey === entry.item.key}
                  rowRef={(el) => setRowRef(entry.item.key, el)}
                />
              ) : (
                <RequestGroupRow
                  key={`group-${entry.group.id}`}
                  group={entry.group}
                  expanded={expandedGroups.has(entry.group.id)}
                  canReport={canReportIssues}
                  cancellingKey={cancellingKey}
                  bulkCancelling={bulkCancellingId === entry.group.id}
                  onToggle={toggleGroup}
                  csrfToken={csrfToken}
                  onOpenDetail={(ref, extras) => detailHost.openDetail(ref, extras)}
                  onCancelPending={executeCancelPendingInGroup}
                  showRequester={showRequester}
                  highlighted={highlightedKey === `group-${entry.group.id}`}
                  rowRef={(el) => setRowRef(`group-${entry.group.id}`, el)}
                />
              ),
            )}
          </ul>
        )}
        {moreAvailable && !loading && (
          <div ref={sentinelRef} className="flex flex-col items-center gap-2 py-2">
            {loadMoreError !== null && (
              <p role="alert" className="text-xs text-status-error">
                {loadMoreError} Existing requests are still shown.
              </p>
            )}
            <button
              type="button"
              onClick={handleLoadMore}
              disabled={loadingMore}
              aria-busy={loadingMore ? 'true' : undefined}
              className="tape-deck-btn min-h-[40px] px-4 py-1.5 text-xs text-ink disabled:opacity-50 sm:min-h-0"
            >
              {loadingMore ? 'Loading more…' : loadMoreError !== null ? 'Retry' : 'Load more'}
            </button>
          </div>
        )}
      </div>
      <DetailHost
        registry={detailRegistry}
        state={detailHost}
        csrfToken={csrfToken}
        isAdmin={isAdmin}
        onNavigate={onNavigate ?? (() => undefined)}
      />
    </PageFrame>
  );
}
