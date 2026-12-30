import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { Bell, Check, CheckCheck, Settings, Trash2 } from 'lucide-react';
import { navigate, parseRoute } from '../../navigation';
import {
  classifyLink,
  createDefaultInboxRegistry,
  filterInboxRegistry,
  markItemRead,
  mergeSettled,
  routeAction,
  sumSettledUnread,
  type InboxRegistry,
  type UnifiedInboxItem,
} from '../../notifications';
import { useHistoryLayer } from '../../hooks/useHistoryLayer';
import { ConfirmButton, StatusChip, useToast } from '../ui';

export interface NotificationBellProps {
  readonly csrfToken: string | null;
  readonly userId: number | null;
  /** Only inbox sources whose feature is available are fetched or polled. */
  readonly availableFeatures: ReadonlySet<string>;
  readonly onOpenNotificationSettings: () => void;
}

const POLL_INTERVAL_MS = 60_000;

function formatRelativeDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export interface MarkAllReadButtonProps {
  readonly mutating: boolean;
  readonly csrfToken: string | null;
  readonly unread: number;
  readonly onClick: () => void;
}

export function MarkAllReadButton({
  mutating,
  csrfToken,
  unread,
  onClick,
}: MarkAllReadButtonProps): JSX.Element {
  return (
    <button
      type="button"
      disabled={mutating || !csrfToken || unread === 0}
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded-ctl px-2 py-1 text-tiny text-amber hover:bg-elevated disabled:opacity-50"
    >
      <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
      <span>Mark all read</span>
    </button>
  );
}

/** Marks items belonging to succeeded adapters as read in place. */
export function applyMarkAllRead(
  items: readonly UnifiedInboxItem[],
  succeededAdapterIds: ReadonlySet<string>,
): UnifiedInboxItem[] {
  if (succeededAdapterIds.size === 0) return [...items];
  return items.map((item) =>
    succeededAdapterIds.has(item.adapterId) ? { ...item, read: true } : item,
  );
}

interface NotificationPollContextValue {
  readonly unread: number;
  readonly setUnread: Dispatch<SetStateAction<number>>;
  readonly registry: InboxRegistry;
}

const NotificationPollContext = createContext<NotificationPollContextValue | null>(null);

export interface NotificationPollProviderProps {
  readonly csrfToken: string | null;
  readonly userId: number | null;
  /** Only inbox sources whose feature is available are fetched or polled. */
  readonly availableFeatures: ReadonlySet<string>;
  readonly children: ReactNode;
}

/**
 * Shares one unread-count poller and inbox registry across all NotificationBell mounts
 * (e.g. desktop + mobile header slots), pausing while the document is hidden.
 */
export function NotificationPollProvider({
  csrfToken,
  userId,
  availableFeatures,
  children,
}: NotificationPollProviderProps): JSX.Element {
  const [unread, setUnread] = useState(0);
  const mountedRef = useRef(true);
  const csrfRef = useRef<string | null>(csrfToken);
  csrfRef.current = csrfToken;

  const allSources = useMemo(() => createDefaultInboxRegistry(() => csrfRef.current), []);
  const featureKey = [...availableFeatures].sort().join(',');
  // Filtered before any fetch or poll runs; the set's identity changes on every refresh, its contents rarely.
  const registry = useMemo(
    () => filterInboxRegistry(allSources, new Set(featureKey === '' ? [] : featureKey.split(','))),
    [allSources, featureKey],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setUnread(0);
  }, [userId]);

  const pollUnread = useCallback(async (): Promise<void> => {
    if (userId === null) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    const results = await Promise.allSettled(registry.list().map((a) => a.fetchUnread()));
    if (!mountedRef.current) return;
    setUnread(sumSettledUnread(results));
  }, [userId, registry]);

  useEffect(() => {
    if (userId === null) return;
    if (typeof document === 'undefined' || !document.hidden) {
      void pollUnread();
    }
    const timerId = window.setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        void pollUnread();
      }
    }, POLL_INTERVAL_MS);
    const handleVisibilityChange = (): void => {
      if (!document.hidden) {
        void pollUnread();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    return () => {
      window.clearInterval(timerId);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [userId, pollUnread]);

  const value = useMemo<NotificationPollContextValue>(
    () => ({ unread, setUnread, registry }),
    [unread, registry],
  );

  return (
    <NotificationPollContext.Provider value={value}>
      {children}
    </NotificationPollContext.Provider>
  );
}

function NotificationBellInner({
  csrfToken,
  userId,
  onOpenNotificationSettings,
  poll,
}: Omit<NotificationBellProps, 'availableFeatures'> & {
  readonly poll: NotificationPollContextValue;
}): JSX.Element {
  const { unread, setUnread, registry } = poll;
  const [open, setOpen] = useState(false);
  useHistoryLayer(open, () => setOpen(false));
  const [items, setItems] = useState<UnifiedInboxItem[]>([]);
  const [failedSources, setFailedSources] = useState<string[]>([]);
  const [loadingInbox, setLoadingInbox] = useState(false);
  const [mutating, setMutating] = useState(false);
  const toast = useToast();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setOpen(false);
    setItems([]);
    setFailedSources([]);
  }, [userId]);

  const loadInbox = useCallback(async (): Promise<void> => {
    if (userId === null) return;
    setLoadingInbox(true);
    try {
      const adapters = registry.list();
      const [itemResults, unreadResults] = await Promise.all([
        Promise.allSettled(adapters.map((a) => a.fetchItems())),
        Promise.allSettled(adapters.map((a) => a.fetchUnread())),
      ]);
      if (!mountedRef.current) return;
      const merged = mergeSettled(adapters, itemResults);
      setItems(merged.items);
      setFailedSources(merged.failed);
      setUnread(sumSettledUnread(unreadResults));
    } finally {
      if (mountedRef.current) setLoadingInbox(false);
    }
  }, [userId, registry]);

  useEffect(() => {
    if (!open) return;
    void loadInbox();
  }, [open, loadInbox]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    const handlePointerDown = (e: MouseEvent): void => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [open]);

  const runMutation = async (task: () => Promise<void>): Promise<boolean> => {
    setMutating(true);
    try {
      await task();
      return true;
    } catch (err) {
      if (mountedRef.current) {
        toast.error(err instanceof Error ? err.message : 'Notification action failed');
      }
      return false;
    } finally {
      if (mountedRef.current) setMutating(false);
    }
  };

  const handleMarkRead = async (key: string): Promise<void> => {
    const routed = routeAction(registry, key);
    if (!routed || !csrfToken) return;
    const target = items.find((item) => item.key === key);
    const ok = await runMutation(() => routed.adapter.markRead(routed.itemId));
    if (!ok || !mountedRef.current) return;
    setItems((prev) => markItemRead(prev, key));
    if (target && !target.read) setUnread((prev) => Math.max(0, prev - 1));
  };

  const handleMarkAllRead = async (): Promise<void> => {
    if (!csrfToken) return;
    setMutating(true);
    try {
      const adapters = registry.list();
      const results = await Promise.allSettled(adapters.map((a) => a.markAllRead()));
      if (!mountedRef.current) return;
      const succeededIds = new Set<string>();
      const failedLabels: string[] = [];
      adapters.forEach((adapter, i) => {
        if (results[i]?.status === 'fulfilled') {
          succeededIds.add(adapter.id);
        } else {
          failedLabels.push(adapter.label);
        }
      });
      if (succeededIds.size > 0) {
        setItems((prev) => applyMarkAllRead(prev, succeededIds));
        setUnread((prev) =>
          failedLabels.length === 0
            ? 0
            : Math.max(
                0,
                prev -
                  items.filter((item) => !item.read && succeededIds.has(item.adapterId)).length,
              ),
        );
      }
      if (failedLabels.length > 0) {
        toast.error(`Could not mark ${failedLabels.join(', ')} as read.`);
      }
    } finally {
      if (mountedRef.current) setMutating(false);
    }
  };

  const handleDelete = async (key: string): Promise<void> => {
    const routed = routeAction(registry, key);
    const remove = routed?.adapter.remove;
    if (!routed || !remove || !csrfToken) return;
    const target = items.find((item) => item.key === key);
    const ok = await runMutation(() => remove.call(routed.adapter, routed.itemId));
    if (!ok || !mountedRef.current) return;
    setItems((prev) => prev.filter((item) => item.key !== key));
    if (target && !target.read) setUnread((prev) => Math.max(0, prev - 1));
  };

  const handleItemClick = (item: UnifiedInboxItem): void => {
    if (!item.read) void handleMarkRead(item.key);
    const action = classifyLink(item.link);
    if (action.kind === 'hash') {
      setOpen(false);
      navigate(parseRoute(action.hash));
    } else if (action.kind === 'external') {
      window.open(action.url, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-label={unread > 0 ? `Notifications (${unread} unread)` : 'Notifications'}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-active={open ? 'true' : 'false'}
        onClick={() => setOpen((prev) => !prev)}
        className="tape-deck-btn relative inline-flex h-9 w-9 items-center justify-center p-0 text-ink-secondary"
      >
        <Bell className="h-4 w-4 text-amber" aria-hidden="true" />
        {unread > 0 && (
          <span
            aria-hidden="true"
            className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-ctl bg-amber px-1 text-micro font-bold leading-none text-obsidian shadow-led-amber"
          >
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications inbox"
          className="absolute right-0 z-50 mt-2 w-80 max-w-[calc(100vw-1.5rem)] rounded-card border border-line bg-surface shadow-2xl sm:w-96"
        >
          <div className="flex items-center justify-between border-b border-line-subtle px-3 py-2.5">
            <span className="text-xs font-semibold uppercase tracking-wider text-ink">
              Notifications
            </span>
            <MarkAllReadButton
              mutating={mutating}
              csrfToken={csrfToken}
              unread={unread}
              onClick={() => void handleMarkAllRead()}
            />
          </div>

          <div className="max-h-80 overflow-y-auto">
            {failedSources.length > 0 && (
              <p role="alert" className="border-b border-line-subtle p-2 text-tiny text-status-error">
                Could not load: {failedSources.join(', ')}.
              </p>
            )}
            {loadingInbox && items.length === 0 ? (
              <p className="p-4 text-xs text-ink-secondary">Loading notifications…</p>
            ) : items.length === 0 ? (
              <p className="p-4 text-center text-xs text-ink-muted">No notifications yet.</p>
            ) : (
              <ul className="divide-y divide-line-subtle">
                {items.map((item) => {
                  const isUnread = !item.read;
                  const hasLink = classifyLink(item.link).kind !== 'none';
                  const canRemove = registry.get(item.adapterId)?.remove !== undefined;
                  const content = (
                    <>
                      <div className="flex items-center gap-1.5">
                        {isUnread && (
                          <span
                            aria-hidden="true"
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber"
                          />
                        )}
                        <p className="truncate font-semibold text-ink">{item.title}</p>
                      </div>
                      <p className="mt-0.5 text-tiny text-ink-secondary">{item.body}</p>
                      <div className="mt-1 flex items-center gap-2">
                        <StatusChip tone="neutral" label={item.sourceLabel} />
                        <span className="text-micro text-ink-muted">
                          {formatRelativeDate(item.createdAt)}
                        </span>
                      </div>
                    </>
                  );
                  return (
                    <li
                      key={item.key}
                      className={`px-3 py-2.5 text-xs ${
                        isUnread ? 'bg-elevated' : 'bg-surface opacity-80'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        {hasLink ? (
                          <button
                            type="button"
                            onClick={() => handleItemClick(item)}
                            className="min-w-0 flex-1 text-left"
                          >
                            {content}
                          </button>
                        ) : (
                          <div className="min-w-0 flex-1">{content}</div>
                        )}

                        <div className="flex shrink-0 items-center gap-1">
                          {isUnread && (
                            <button
                              type="button"
                              disabled={mutating || !csrfToken}
                              onClick={() => void handleMarkRead(item.key)}
                              aria-label={`Mark ${item.title} as read`}
                              className="rounded-ctl p-1 text-ink-secondary hover:bg-line-subtle hover:text-amber disabled:opacity-50"
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                          {canRemove && (
                            <ConfirmButton
                              iconOnly
                              variant="danger"
                              disabled={mutating || !csrfToken}
                              onConfirm={() => handleDelete(item.key)}
                              ariaLabel={`Delete ${item.title}`}
                              className="rounded-ctl p-1 text-ink-secondary hover:bg-line-subtle hover:text-status-error disabled:opacity-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </ConfirmButton>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="border-t border-line-subtle p-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenNotificationSettings();
              }}
              className="tape-deck-btn flex w-full items-center justify-center gap-1.5 px-3 py-1.5 text-tiny text-ink-secondary hover:text-ink"
            >
              <Settings className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
              <span>Notification settings</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function NotificationBell({
  csrfToken,
  userId,
  availableFeatures,
  onOpenNotificationSettings,
}: NotificationBellProps): JSX.Element {
  const shared = useContext(NotificationPollContext);
  if (shared) {
    return (
      <NotificationBellInner
        csrfToken={csrfToken}
        userId={userId}
        onOpenNotificationSettings={onOpenNotificationSettings}
        poll={shared}
      />
    );
  }
  return (
    <NotificationPollProvider
      csrfToken={csrfToken}
      userId={userId}
      availableFeatures={availableFeatures}
    >
      <NotificationBellStandalone
        csrfToken={csrfToken}
        userId={userId}
        onOpenNotificationSettings={onOpenNotificationSettings}
      />
    </NotificationPollProvider>
  );
}

function NotificationBellStandalone({
  csrfToken,
  userId,
  onOpenNotificationSettings,
}: Omit<NotificationBellProps, 'availableFeatures'>): JSX.Element {
  const poll = useContext(NotificationPollContext);
  if (!poll) {
    throw new Error('NotificationBellStandalone must be rendered inside NotificationPollProvider');
  }
  return (
    <NotificationBellInner
      csrfToken={csrfToken}
      userId={userId}
      onOpenNotificationSettings={onOpenNotificationSettings}
      poll={poll}
    />
  );
}
