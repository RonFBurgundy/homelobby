import { useCallback, useEffect, useState } from 'react';
import { History } from 'lucide-react';
import type { TrackseerrListen } from '@homelobby/shared';
import { fetchMusicListens } from '../../services/accountApi';
import { ListRow, SettingsCard, StatusChip } from '../ui';

const PAGE_SIZE = 20;

export function formatPlayedAt(iso: string, now: Date): string {
  const played = new Date(iso);
  const diffMs = now.getTime() - played.getTime();
  if (Number.isNaN(played.getTime())) return '';
  if (diffMs < 60_000) return 'just now';
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return played.toISOString().slice(0, 10);
}

export interface ListeningHistoryBodyProps {
  readonly items: readonly TrackseerrListen[];
  readonly hasMore: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly now: Date;
  readonly onLoadMore: () => void;
}

export function ListeningHistoryBody({
  items,
  hasMore,
  loading,
  error,
  now,
  onLoadMore,
}: ListeningHistoryBodyProps): JSX.Element {
  return (
    <>
      {error ? (
        <p role="alert" className="text-xs text-status-error">
          {error}
        </p>
      ) : null}
      {loading && items.length === 0 && !error ? (
        <div role="status" aria-label="Loading listening history" className="min-h-[14rem] space-y-2">
          <div className="h-12 animate-pulse rounded-ctl bg-elevated" />
          <div className="h-12 animate-pulse rounded-ctl bg-elevated" />
          <div className="h-12 animate-pulse rounded-ctl bg-elevated" />
          <div className="h-12 animate-pulse rounded-ctl bg-elevated" />
        </div>
      ) : null}
      {items.length === 0 && !error && !loading ? (
        <p className="text-xs text-ink-muted">
          Nothing played yet. Listens from Plex show up here once scrobbling is on.
        </p>
      ) : null}
      {items.length > 0 ? (
        <ul className="divide-y divide-line-subtle rounded-ctl border border-line-subtle bg-card">
          {items.map((item) => (
            <ListRow
              key={item.id}
              title={item.title}
              subtitle={item.album ? `${item.artist} — ${item.album}` : item.artist}
              meta={formatPlayedAt(item.playedAt, now)}
              status={item.source ? <StatusChip tone="neutral" label={item.source} /> : undefined}
            />
          ))}
        </ul>
      ) : null}
      {hasMore ? (
        <button
          type="button"
          onClick={onLoadMore}
          disabled={loading}
          className="tape-deck-btn mt-3 inline-flex h-8 items-center px-3 text-micro text-amber disabled:opacity-50"
        >
          Load more
        </button>
      ) : null}
    </>
  );
}

export function ListeningHistorySection(): JSX.Element | null {
  const [items, setItems] = useState<readonly TrackseerrListen[]>([]);
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [configured, setConfigured] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (offset: number): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchMusicListens({ limit: PAGE_SIZE, offset });
      setConfigured(res.configured);
      setItems((prev) => (offset === 0 ? res.items : [...prev, ...res.items]));
      setHasMore(res.hasMore);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load listening history.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(0);
  }, [load]);

  if (!configured) {
    return null;
  }

  return (
    <SettingsCard className="xl:col-span-2" icon={<History className="h-4 w-4 text-amber" aria-hidden="true" />} title="Recently played">
      <ListeningHistoryBody
        items={items}
        hasMore={hasMore}
        loading={loading}
        error={error}
        now={new Date()}
        onLoadMore={() => void load(items.length)}
      />
    </SettingsCard>
  );
}
