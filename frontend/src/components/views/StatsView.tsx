import { useCallback, useEffect, useRef, useState } from 'react';
import { BarChart3, Info, RefreshCw } from 'lucide-react';
import type {
  AdminActivityUser,
  PlayerStat,
  RecentPlayItem,
  UserStat,
  UserStatsResponse,
  WatchHistoryItem,
  WatchTimeBucket,
} from '@homelobby/shared';
import type { ActivityFilters, UseActivityResult, UseSetupResult } from '../../hooks';
import { formatDuration, formatTime } from '../../lib';
import { fetchStatHighlightsFor, fetchWatchHistoryFor, type StatsTarget } from '../../services';
import { ActivityFeed, ActivitySummary, SetupCard, SetupOverview, formatPlayedAt } from '../stats';
import { Field, ListRow, Select, useToast } from '../ui';

export interface StatsViewProps {
  readonly stats: UserStatsResponse | null;
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly error: string | null;
  readonly onRefresh: () => Promise<void>;
  readonly isAdmin: boolean;
  readonly statsAvailable: boolean;
  readonly viewing: 'server' | number;
  readonly users: readonly AdminActivityUser[];
  readonly onViewingChange: (next: 'server' | number) => void;
  /** Filtered results for the activity card. */
  readonly activity: UseActivityResult;
  /** Unfiltered results for the summary card and the service options. */
  readonly summary: UseActivityResult;
  readonly setup?: UseSetupResult;
  readonly filters: ActivityFilters;
  readonly onFiltersChange: (next: ActivityFilters) => void;
  readonly target: StatsTarget;
  readonly serviceNames?: ReadonlyMap<string, string>;
  readonly appName?: string;
  /** Opens an in-app page target from a setup item. */
  readonly onNavigate?: (target: string) => void;
}

function getBucketLabel(queryDays: number): string {
  switch (queryDays) {
    case 1:
      return 'Last 24 Hours';
    case 7:
      return 'Last 7 Days';
    case 30:
      return 'Last 30 Days';
    case 0:
      return 'All time';
    default:
      return `Last ${queryDays} Days`;
  }
}

function HighlightCard({ stat }: { readonly stat: UserStat }): JSX.Element {
  return (
    <article
      title={stat.hint}
      className="flex flex-col justify-between gap-2 rounded-card border border-line bg-card p-3.5 transition-colors hover:border-line-hover hover:bg-card-hover"
    >
      <span className="text-micro font-semibold uppercase tracking-wider text-ink-secondary">
        {stat.label}
      </span>
      <div className="text-xl font-semibold tracking-tight text-amber">
        {stat.value}
      </div>
      {stat.hint ? (
        <div className="text-xs text-ink-muted">{stat.hint}</div>
      ) : null}
    </article>
  );
}

function WatchTimeCard({ bucket }: { readonly bucket: WatchTimeBucket }): JSX.Element {
  const playLabel = bucket.totalPlays === 1 ? 'play' : 'plays';

  return (
    <article className="flex flex-col justify-between gap-2 rounded-card border border-line bg-card p-3.5 transition-colors hover:border-line-hover hover:bg-card-hover">
      <span className="text-micro font-semibold uppercase tracking-wider text-ink-secondary">
        {getBucketLabel(bucket.queryDays)}
      </span>
      <div className="text-xl font-semibold tracking-tight text-amber">
        {formatDuration(bucket.totalTimeSeconds)}
      </div>
      <div className="text-xs text-ink-muted">
        <strong className="font-medium text-ink">{bucket.totalPlays}</strong>{' '}
        {playLabel}
      </div>
    </article>
  );
}

function TopPlayerRow({
  player,
  maxPlays,
}: {
  readonly player: PlayerStat;
  readonly maxPlays: number;
}): JSX.Element {
  const widthPercent =
    maxPlays > 0 && player.totalPlays > 0
      ? Math.max(4, Math.round((player.totalPlays / maxPlays) * 100))
      : 0;
  const playLabel = player.totalPlays === 1 ? 'play' : 'plays';

  return (
    <li className="space-y-1.5 border-b border-line-subtle pb-2.5 last:border-b-0 last:pb-0">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium text-ink">
            {player.playerName}
          </span>
          {player.platform && (
            <span className="shrink-0 rounded-ctl border border-line bg-surface px-1.5 py-0.5 text-micro uppercase tracking-wider text-ink-secondary">
              {player.platform}
            </span>
          )}
        </div>
        <span className="shrink-0 text-xs text-ink-secondary">
          <strong className="font-medium text-ink">{player.totalPlays}</strong>{' '}
          {playLabel}
        </span>
      </div>
      <div
        className="h-1 w-full overflow-hidden rounded-hair bg-surface"
        aria-hidden="true"
      >
        <div className="h-full bg-amber" style={{ width: `${widthPercent}%` }} />
      </div>
    </li>
  );
}

function RecentPlayRow({ item }: { readonly item: RecentPlayItem }): JSX.Element {
  const completed = item.watchedStatus >= 0.85;
  const indicatorClass = completed
    ? 'bg-status-success shadow-led-success'
    : 'bg-amber shadow-led-amber';
  const displayTitle = item.fullTitle.trim().length > 0 ? item.fullTitle : item.title;

  return (
    <li className="flex items-start justify-between gap-3 border-b border-line-subtle pb-2.5 last:border-b-0 last:pb-0">
      <div className="flex min-w-0 items-start gap-2.5">
        <span
          className={`mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full ${indicatorClass}`}
          title={completed ? 'Watched' : 'In progress'}
          aria-label={completed ? 'Watched' : 'In progress'}
        />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-ink">{displayTitle}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-secondary">
            <span className="rounded-ctl border border-line bg-surface px-1.5 py-0.5 text-micro uppercase tracking-wider text-ink-secondary">
              {item.mediaType}
            </span>
            {item.year !== null && <span>{item.year}</span>}
            {item.player && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate">{item.player}</span>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="shrink-0 text-right">
        <div className="text-xs font-medium text-ink">
          {formatDuration(item.durationSeconds)}
        </div>
        <div className="mt-0.5 text-micro uppercase tracking-wider text-ink-muted">
          {formatPlayedAt(item.playedAt)}
        </div>
      </div>
    </li>
  );
}

const HISTORY_PAGE_SIZE = 25;

function WatchHistorySection({ target }: { readonly target: StatsTarget }): JSX.Element {
  const [items, setItems] = useState<WatchHistoryItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loadedCount = useRef(0);
  const inFlight = useRef(false);

  const loadMore = useCallback(async (): Promise<void> => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    setError(null);
    try {
      const page = await fetchWatchHistoryFor(target, loadedCount.current, HISTORY_PAGE_SIZE);
      if (page.configured) {
        loadedCount.current += page.items.length;
        setItems((prev) => [...prev, ...page.items]);
        setHasMore(page.hasMore);
      }
    } catch (err) {
      console.warn('Failed to load watch history', err);
      setError('Could not load watch history.');
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, [target]);

  useEffect(() => {
    void loadMore();
  }, [loadMore]);

  return (
    <section
      aria-label="Watch history"
      className="rounded-card border border-line bg-card p-4"
    >
      <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
        Watch history
      </h2>
      {error && (
        <p role="alert" className="mb-2 text-xs text-status-error">
          {error}
        </p>
      )}
      {items.length === 0 && !loading && !error ? (
        <p className="text-xs text-ink-muted">No watch history recorded yet.</p>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => (
            <ListRow
              key={item.id}
              title={item.title}
              subtitle={item.mediaType}
              meta={`${formatPlayedAt(item.date)} · ${formatDuration(item.durationSeconds)}`}
              status={`${item.percentComplete}%`}
            />
          ))}
        </ul>
      )}
      {(hasMore || loading) && (
        <button
          type="button"
          disabled={loading}
          onClick={() => {
            void loadMore();
          }}
          className="tape-deck-btn mt-3 h-9 px-3 text-xs"
        >
          {loading ? 'Loading…' : 'Load more'}
        </button>
      )}
    </section>
  );
}

export function StatsView({
  stats,
  loading,
  refreshing,
  error,
  onRefresh,
  isAdmin,
  statsAvailable,
  viewing,
  users,
  onViewingChange,
  activity,
  summary,
  setup,
  filters,
  onFiltersChange,
  target,
  serviceNames,
  appName = 'Home Lobby',
  onNavigate,
}: StatsViewProps): JSX.Element {
  const toast = useToast();
  const isServerView = isAdmin && viewing === 'server';
  const [highlights, setHighlights] = useState<UserStat[]>([]);
  const highlightsSeqRef = useRef(0);
  const targetUserId = target?.userId ?? null;

  const loadHighlights = useCallback(async (): Promise<void> => {
    if (isServerView) {
      setHighlights([]);
      return;
    }
    const seq = ++highlightsSeqRef.current;
    try {
      const next = await fetchStatHighlightsFor(targetUserId === null ? null : { userId: targetUserId });
      if (seq === highlightsSeqRef.current) {
        setHighlights(next);
      }
    } catch (err) {
      console.warn('Failed to load stat highlights', err);
      if (seq === highlightsSeqRef.current) {
        setHighlights([]);
      }
    }
  }, [isServerView, targetUserId]);

  useEffect(() => {
    setHighlights([]);
    if (!isServerView) {
      void loadHighlights();
    }
  }, [isServerView, loadHighlights]);

  const maxPlayerPlays =
    stats?.configured === true && stats.topPlayers.length > 0
      ? Math.max(...stats.topPlayers.map((player) => player.totalPlays))
      : 0;

  useEffect(() => {
    if (statsAvailable && !isServerView && error && stats !== null) {
      toast.error(error);
    }
  }, [error, isServerView, stats, statsAvailable, toast]);

  const handleRefresh = (): void => {
    if (!isServerView && statsAvailable) {
      void onRefresh();
    }
    if (!isServerView) {
      void loadHighlights();
    }
    void activity.refresh();
    void summary.refresh();
    void setup?.refresh();
  };

  const serviceOptions = summary.data?.summary.byService ?? [];
  const targetKey = target === null ? 'me' : `user-${target.userId}`;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface p-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <BarChart3 className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
          <h1 className="text-sm font-semibold uppercase tracking-wide text-ink">
            {isAdmin ? 'Stats' : 'Your stats'}
          </h1>
          {!isServerView && statsAvailable && stats?.configured === true && (
            <span className="rounded-ctl border border-amber/40 bg-amber/10 px-1.5 py-0.5 text-micro font-semibold uppercase tracking-wider text-amber">
              {stats.username}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-end gap-3">
          {!isServerView && statsAvailable && stats?.configured === true && (
            <span className="self-center text-micro uppercase tracking-wider text-ink-muted">
              Updated {formatTime(stats.fetchedAt)}
            </span>
          )}

          {isAdmin && (
            <div className="min-w-[10rem]">
              <Field label="Viewing">
                <Select
                  name="viewing"
                  value={viewing === 'server' ? 'server' : String(viewing)}
                  onChange={(event) => {
                    const raw = event.target.value;
                    onViewingChange(raw === 'server' ? 'server' : Number(raw));
                  }}
                >
                  <option value="server">Everyone</option>
                  {users.map((user) => (
                    <option key={user.id} value={String(user.id)}>
                      {user.username}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          )}

          <button
            type="button"
            disabled={refreshing}
            onClick={handleRefresh}
            className="tape-deck-btn h-10 shrink-0 px-3 text-xs"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-amber ${refreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto pt-4 space-y-4">
        {isServerView ? (
          <>
            {summary.data !== null && (
              <div className="space-y-1.5">
                <ActivitySummary
                  summary={summary.data.summary}
                  onViewingChange={onViewingChange}
                  onServiceSelect={(slug) => onFiltersChange({ ...filters, services: [slug] })}
                  selectedService={filters.services?.[0]}
                  serviceNames={serviceNames}
                  appName={appName}
                />
                <p className="text-xs text-ink-muted">
                  Based on each person&apos;s recent activity. Updates every couple of minutes.
                </p>
              </div>
            )}

            {setup && (
              <SetupOverview
                data={setup.overview}
                loading={setup.loading}
                error={setup.error}
                onViewingChange={onViewingChange}
                serviceNames={serviceNames}
                appName={appName}
              />
            )}

            <ActivityFeed
              data={activity.data}
              loading={activity.loading}
              error={activity.error}
              filters={filters}
              onFiltersChange={onFiltersChange}
              serviceOptions={serviceOptions}
              showUser
              serviceNames={serviceNames}
              appName={appName}
            />
          </>
        ) : (
          <>
            {highlights.length > 0 && (
              <section aria-label="Highlights">
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  {highlights.map((stat) => (
                    <HighlightCard key={stat.id} stat={stat} />
                  ))}
                </div>
              </section>
            )}

            {setup && (
              <SetupCard
                data={setup.setup}
                loading={setup.loading}
                error={setup.error}
                serviceNames={serviceNames}
                appName={appName}
                onNavigate={onNavigate}
              />
            )}

            {statsAvailable && (
              <>
                {error && stats === null && (
                  <div
                    role="alert"
                    className="rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
                  >
                    {error}
                  </div>
                )}

                {loading && !stats ? (
                  <div className="rounded-card border border-line bg-card p-6 text-center text-xs text-ink-secondary">
                    Loading watch stats…
                  </div>
                ) : !stats ? (
                  <div className="rounded-card border border-line bg-card p-6 text-center">
                    <p className="text-sm font-medium text-ink">
                      Stats unavailable
                    </p>
                    <p className="mt-1 text-xs text-ink-secondary">
                      Try refreshing.
                    </p>
                  </div>
                ) : !stats.configured ? (
                  <section
                    aria-label="Stats integration status"
                    className="flex items-start gap-3 rounded-card border border-line bg-card p-4"
                  >
                    <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
                    <div>
                      <h2 className="text-sm font-semibold text-ink">
                        Stats integration not configured
                      </h2>
                      <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                        {stats.reason}
                      </p>
                    </div>
                  </section>
                ) : (
                  <>
                    <section aria-label="Watch time summary">
                      {stats.watchTime.length === 0 ? (
                        <div className="rounded-card border border-line bg-card p-4 text-xs text-ink-secondary">
                          No watch time recorded yet.
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                          {stats.watchTime.map((bucket) => (
                            <WatchTimeCard key={bucket.queryDays} bucket={bucket} />
                          ))}
                        </div>
                      )}
                    </section>

                    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                      <section
                        aria-label="Top players"
                        className="rounded-card border border-line bg-card p-4"
                      >
                        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                          Top players
                        </h2>
                        {stats.topPlayers.length === 0 ? (
                          <p className="text-xs text-ink-muted">No player activity recorded yet.</p>
                        ) : (
                          <ul className="space-y-3">
                            {stats.topPlayers.map((player) => (
                              <TopPlayerRow
                                key={`${player.playerName}-${player.platform}`}
                                player={player}
                                maxPlays={maxPlayerPlays}
                              />
                            ))}
                          </ul>
                        )}
                      </section>

                      <section
                        aria-label="Recent plays"
                        className="rounded-card border border-line bg-card p-4"
                      >
                        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                          Recent plays
                        </h2>
                        {stats.recentHistory.length === 0 ? (
                          <p className="text-xs text-ink-muted">No recent plays recorded yet.</p>
                        ) : (
                          <ul className="space-y-3">
                            {stats.recentHistory.map((item, idx) => (
                              <RecentPlayRow
                                key={`${item.playedAt}-${item.title}-${idx}`}
                                item={item}
                              />
                            ))}
                          </ul>
                        )}
                      </section>
                    </div>
                  </>
                )}
              </>
            )}

            <ActivityFeed
              data={activity.data}
              loading={activity.loading}
              error={activity.error}
              filters={filters}
              onFiltersChange={onFiltersChange}
              serviceOptions={serviceOptions}
              serviceNames={serviceNames}
              appName={appName}
            />

            {statsAvailable && stats?.configured === true && (
              <WatchHistorySection key={targetKey} target={target} />
            )}
          </>
        )}
      </div>
    </div>
  );
}
