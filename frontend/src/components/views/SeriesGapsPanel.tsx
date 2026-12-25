import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import type {
  CollectionGapContentType,
  CollectionGapMissingVolume,
  CollectionGapsResponse,
  SeriesGap,
} from '@homelobby/shared';
import { postBookRequest } from '../../services/api';
import { fetchCollectionGaps, refreshCollectionGaps } from '../../services/collectionGapsApi';
import { ListRow, StatusChip, useToast } from '../ui';

const POLL_MS = 5_000;
const MAX_POLLS = 120;

export interface SeriesGapsPanelProps {
  /** Only series collected in this format are listed. */
  readonly format: CollectionGapContentType;
  readonly csrfToken?: string | null;
  readonly isAdmin?: boolean;
  /** Test seam; defaults to the global fetch. */
  readonly fetchImpl?: typeof fetch;
}

function volumeKey(volume: CollectionGapMissingVolume): string {
  return `${volume.contentType}:${volume.providerId}`;
}

function positionLabel(position: number | null): string {
  return position === null ? '' : `#${position} `;
}

function messageOf(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.length > 0 ? err.message : fallback;
}

/**
 * "Missing from your series": volumes the library lacks, per series, with a Request button on
 * each. Requests go through the regular book request route, so quotas and approval still apply.
 */
export function SeriesGapsPanel({
  format,
  csrfToken = null,
  isAdmin = false,
  fetchImpl = fetch,
}: SeriesGapsPanelProps): JSX.Element {
  const toast = useToast();
  const [data, setData] = useState<CollectionGapsResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [requested, setRequested] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const polls = useRef<number>(0);

  const load = useCallback(async (): Promise<CollectionGapsResponse | null> => {
    try {
      const next = await fetchCollectionGaps(fetchImpl);
      setData(next);
      setLoadError(null);
      return next;
    } catch (err) {
      console.error('Unable to load missing series volumes', err);
      const msg = messageOf(err, 'Unable to load missing volumes.');
      setData((current) => {
        if (current !== null) {
          toast.error(msg);
        } else {
          setLoadError(msg);
        }
        return current;
      });
      return null;
    }
  }, [fetchImpl, toast]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    polls.current = 0;
    const tick = async (): Promise<void> => {
      const next = await load();
      if (cancelled) return;
      const working =
        next !== null && (next.pending > 0 || next.sources.some((s) => s.state === 'loading'));
      if (working && polls.current < MAX_POLLS) {
        polls.current += 1;
        timer = setTimeout(() => void tick(), POLL_MS);
      } else {
        setRefreshing(false);
      }
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [load, refreshing]);

  const onRefresh = (): void => {
    if (!csrfToken) return;
    refreshCollectionGaps(csrfToken, fetchImpl)
      .then(() => {
        setRefreshing(true);
        toast.info('Checking your series. This can take a couple of minutes.');
      })
      .catch((err: unknown) => {
        console.error('Unable to refresh missing series volumes', err);
        toast.error(messageOf(err, 'Unable to refresh right now.'));
      });
  };

  const request = (gap: SeriesGap, volume: CollectionGapMissingVolume): void => {
    if (!csrfToken) return;
    const key = volumeKey(volume);
    setBusy((prev) => new Set(prev).add(key));
    postBookRequest(
      {
        kind: volume.contentType,
        externalId: volume.providerId,
        provider: volume.provider,
        title: volume.title,
        authors: gap.author ? [gap.author] : [],
        publishYear: volume.year,
        isbn: null,
        coverUrl: null,
        seriesName: gap.seriesName,
        seriesPosition: volume.position,
        sourceUrl: null,
        note: '',
      },
      csrfToken,
    )
      .then(() => setRequested((prev) => new Set(prev).add(key)))
      .catch((err: unknown) => {
        console.error('Unable to request a missing volume', err);
        toast.error(messageOf(err, 'Request failed.'));
      })
      .finally(() =>
        setBusy((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        }),
      );
  };

  return (
    <SeriesGapsList
      format={format}
      data={data}
      loadError={loadError}
      refreshing={refreshing}
      canRefresh={isAdmin}
      canRequest={csrfToken !== null && csrfToken !== ''}
      requested={requested}
      busy={busy}
      requestErrors={{}}
      onRefresh={onRefresh}
      onRequest={request}
    />
  );
}

export interface SeriesGapsListProps {
  readonly format: CollectionGapContentType;
  readonly data: CollectionGapsResponse | null;
  readonly loadError: string | null;
  readonly refreshing: boolean;
  readonly canRefresh: boolean;
  readonly canRequest: boolean;
  /** Volume keys requested in this session, on top of what the server already marks requested. */
  readonly requested: ReadonlySet<string>;
  readonly busy: ReadonlySet<string>;
  readonly requestErrors: Readonly<Record<string, string>>;
  readonly onRefresh: () => void;
  readonly onRequest: (gap: SeriesGap, volume: CollectionGapMissingVolume) => void;
}

/** Pure presentation of the missing-volumes report; no fetching. */
export function SeriesGapsList({
  format,
  data,
  loadError,
  refreshing,
  canRefresh,
  canRequest,
  requested,
  busy,
  requestErrors,
  onRefresh,
  onRequest,
}: SeriesGapsListProps): JSX.Element {
  const unavailable = data?.sources.filter((s) => s.state === 'unavailable') ?? [];
  const series = (data?.series ?? []).filter((gap) => gap.contentType === format);
  const working =
    refreshing ||
    (data !== null && (data.pending > 0 || data.sources.some((s) => s.state === 'loading')));

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <p className="min-w-0 text-xs text-ink-secondary">
          Volumes of series you already have that are not in the library yet.
        </p>
        {canRefresh && data !== null && data.sources.length > 0 ? (
          <button
            type="button"
            onClick={onRefresh}
            disabled={working || !canRefresh}
            className="tape-deck-btn inline-flex h-8 shrink-0 items-center gap-1.5 self-start px-3 text-micro text-ink-secondary disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${working ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        ) : null}
      </div>

      {loadError && data === null ? (
        <div
          role="alert"
          className="rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
        >
          {loadError}
        </div>
      ) : null}

      {working && series.length === 0 ? (
        <p
          role="status"
          className="flex items-center gap-2 rounded-card border border-line-subtle bg-card p-3 text-xs text-ink-secondary"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          Checking your series. This can take a couple of minutes.
        </p>
      ) : null}

      {unavailable.map((source) => (
        <p
          key={source.id}
          role="status"
          className="rounded-card border border-amber/40 bg-amber/10 p-3 text-xs text-amber"
        >
          {source.label}: {source.reason ?? 'Not available right now.'}
        </p>
      ))}

      {data !== null && data.sources.length === 0 ? (
        <p className="rounded-card border border-line-subtle bg-card p-4 text-xs text-ink-secondary">
          Nothing is set up to look for missing volumes yet.
        </p>
      ) : null}

      {data !== null &&
      data.sources.length > 0 &&
      !working &&
      unavailable.length === 0 &&
      series.length === 0 ? (
        <p className="rounded-card border border-line-subtle bg-card p-4 text-xs text-ink-secondary">
          No missing volumes. Every series you have is complete.
        </p>
      ) : null}

      {series.length > 0 ? (
        <ul className="space-y-2" aria-label="Series with missing volumes">
          {series.map((gap) => (
            <ListRow
              key={`${gap.sourceId}:${gap.seriesId}:${gap.contentType}`}
              title={gap.seriesName}
              subtitle={gap.author ?? undefined}
              meta={`${gap.owned.length} in library, ${gap.missing.length} missing`}
              status={<StatusChip tone="attention" label={`${gap.missing.length} missing`} />}
            >
              <ul className="mt-1 space-y-1.5 border-t border-line-subtle pt-2">
                {gap.missing.map((volume) => {
                  const key = volumeKey(volume);
                  const done = volume.requested || requested.has(key);
                  const error = requestErrors[key];
                  return (
                    <li key={key} className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0 break-words text-xs text-ink">
                        <span className="font-mono text-ink-muted">{positionLabel(volume.position)}</span>
                        {volume.title}
                        {volume.year !== null ? (
                          <span className="text-ink-muted"> ({volume.year})</span>
                        ) : null}
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        {error ? (
                          <span role="alert" className="text-micro text-status-error">
                            {error}
                          </span>
                        ) : null}
                        {done ? (
                          <StatusChip tone="success" label="Requested" />
                        ) : (
                          <button
                            type="button"
                            onClick={() => onRequest(gap, volume)}
                            disabled={busy.has(key) || !canRequest}
                            aria-label={`Request ${volume.title}`}
                            className="tape-deck-btn inline-flex h-7 items-center gap-1.5 px-2 text-micro text-amber disabled:opacity-50"
                          >
                            {busy.has(key) ? (
                              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                            ) : null}
                            Request
                          </button>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </ListRow>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
