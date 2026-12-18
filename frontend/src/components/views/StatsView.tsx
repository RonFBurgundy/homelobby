import { useCallback, useEffect, useRef, useState } from 'react';
import { BarChart3, Info, RefreshCw } from 'lucide-react';
import type {
  PlayerStat,
  RecentPlayItem,
  UserStatsResponse,
  WatchHistoryItem,
  WatchTimeBucket,
} from '@homelobby/shared';
import { fetchMyWatchHistory } from '../../services/api';
import { ListRow } from '../ui';

export interface StatsViewProps {
  readonly stats: UserStatsResponse | null;
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly error: string | null;
  readonly onRefresh: () => Promise<void>;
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
      return 'All Time';
    default:
      return `Last ${queryDays} Days`;
  }
}

function formatDuration(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const totalMinutes = Math.floor(safeSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${minutes}m`;
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatPlayedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  const diffSeconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSeconds >= 0 && diffSeconds < 60) {
    return 'Just now';
  }
  if (diffSeconds >= 60 && diffSeconds < 3600) {
    return `${Math.floor(diffSeconds / 60)}m ago`;
  }
  if (diffSeconds >= 3600 && diffSeconds < 86_400) {
    return `${Math.floor(diffSeconds / 3600)}h ago`;
  }
  if (diffSeconds >= 86_400 && diffSeconds < 604_800) {
    return `${Math.floor(diffSeconds / 86_400)}d ago`;
  }

  return date.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function WatchTimeCard({ bucket }: { readonly bucket: WatchTimeBucket }): JSX.Element {
  const playLabel = bucket.totalPlays === 1 ? 'play' : 'plays';

  return (
    <article className="flex flex-col justify-between gap-2 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-3.5 transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--bg-card-hover)]">
      <span className="text-micro font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
        {getBucketLabel(bucket.queryDays)}
      </span>
      <div className="text-xl font-semibold tracking-tight text-amber">
        {formatDuration(bucket.totalTimeSeconds)}
      </div>
      <div className="text-xs text-[var(--text-muted)]">
        <strong className="font-medium text-[var(--text-primary)]">{bucket.totalPlays}</strong>{' '}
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
    <li className="space-y-1.5 border-b border-[var(--border-subtle)] pb-2.5 last:border-b-0 last:pb-0">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium text-[var(--text-primary)]">
            {player.playerName}
          </span>
          {player.platform && (
            <span className="shrink-0 rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-micro uppercase tracking-wider text-[var(--text-secondary)]">
              {player.platform}
            </span>
          )}
        </div>
        <span className="shrink-0 text-xs text-[var(--text-secondary)]">
          <strong className="font-medium text-[var(--text-primary)]">{player.totalPlays}</strong>{' '}
          {playLabel}
        </span>
      </div>
      <div
        className="h-1 w-full overflow-hidden rounded-[2px] bg-[var(--bg-surface)]"
        aria-hidden="true"
      >
        <div className="h-full bg-amber" style={{ width: `${widthPercent}%` }} />
      </div>
    </li>
  );
}

function RecentActivityRow({ item }: { readonly item: RecentPlayItem }): JSX.Element {
  const completed = item.watchedStatus >= 0.85;
  const indicatorClass = completed
    ? 'bg-status-success shadow-led-success'
    : 'bg-amber shadow-led-amber';
  const displayTitle = item.fullTitle.trim().length > 0 ? item.fullTitle : item.title;

  return (
    <li className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-2.5 last:border-b-0 last:pb-0">
      <div className="flex min-w-0 items-start gap-2.5">
        <span
          className={`mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full ${indicatorClass}`}
          title={completed ? 'Watched' : 'In progress'}
          aria-label={completed ? 'Watched' : 'In progress'}
        />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-[var(--text-primary)]">{displayTitle}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-secondary)]">
            <span className="rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-micro uppercase tracking-wider text-[var(--text-secondary)]">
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
        <div className="text-xs font-medium text-[var(--text-primary)]">
          {formatDuration(item.durationSeconds)}
        </div>
        <div className="mt-0.5 text-micro uppercase tracking-wider text-[var(--text-muted)]">
          {formatPlayedAt(item.playedAt)}
        </div>
      </div>
    </li>
  );
}

const HISTORY_PAGE_SIZE = 25;

function WatchHistorySection(): JSX.Element {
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
      const page = await fetchMyWatchHistory(loadedCount.current, HISTORY_PAGE_SIZE);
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
  }, []);

  useEffect(() => {
    void loadMore();
  }, [loadMore]);

  return (
    <section
      aria-label="Watch history"
      className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-4"
    >
      <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
        Watch History
      </h2>
      {error && (
        <p role="alert" className="mb-2 text-xs text-status-error">
          {error}
        </p>
      )}
      {items.length === 0 && !loading && !error ? (
        <p className="text-xs text-[var(--text-muted)]">No watch history recorded yet.</p>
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
          {loading ? 'Loading...' : 'Load more'}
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
}: StatsViewProps): JSX.Element {
  const maxPlayerPlays =
    stats?.configured === true && stats.topPlayers.length > 0
      ? Math.max(...stats.topPlayers.map((player) => player.totalPlays))
      : 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-surface)] p-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <BarChart3 className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
          <h1 className="text-sm font-semibold uppercase tracking-wide text-[var(--text-primary)]">
            Your Listening &amp; Watch Stats
          </h1>
          {stats?.configured === true && (
            <span className="rounded-[3px] border border-amber/40 bg-amber/10 px-1.5 py-0.5 text-micro font-semibold uppercase tracking-wider text-amber">
              {stats.username}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {stats?.configured === true && (
            <span className="text-micro uppercase tracking-wider text-[var(--text-muted)]">
              Updated {formatTime(stats.fetchedAt)}
            </span>
          )}

          <button
            type="button"
            disabled={refreshing}
            onClick={() => {
              void onRefresh();
            }}
            className="tape-deck-btn h-9 shrink-0 px-3 text-xs"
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
        {error && (
          <div
            role="alert"
            className="rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
          >
            {error}
          </div>
        )}

        {loading && !stats ? (
          <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center text-xs text-[var(--text-secondary)]">
            Loading listening &amp; watch stats...
          </div>
        ) : !stats ? (
          <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center">
            <p className="text-sm font-medium text-[var(--text-primary)]">
              Stats unavailable
            </p>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Try refreshing to load your Plex activity.
            </p>
          </div>
        ) : !stats.configured ? (
          <section
            aria-label="Stats integration status"
            className="flex items-start gap-3 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-4"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Stats Integration Not Configured
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                {stats.reason}
              </p>
            </div>
          </section>
        ) : (
          <>
            <section aria-label="Watch time summary">
              {stats.watchTime.length === 0 ? (
                <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-4 text-xs text-[var(--text-secondary)]">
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
                className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-4"
              >
                <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  Top Players
                </h2>
                {stats.topPlayers.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">No player activity recorded yet.</p>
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
                aria-label="Recent activity"
                className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-4"
              >
                <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                  Recent Activity
                </h2>
                {stats.recentHistory.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">No recent plays recorded yet.</p>
                ) : (
                  <ul className="space-y-3">
                    {stats.recentHistory.map((item, idx) => (
                      <RecentActivityRow
                        key={`${item.playedAt}-${item.title}-${idx}`}
                        item={item}
                      />
                    ))}
                  </ul>
                )}
              </section>
            </div>

            <WatchHistorySection />
          </>
        )}
      </div>
    </div>
  );
}
