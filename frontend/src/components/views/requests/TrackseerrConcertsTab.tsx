import { useCallback, useEffect, useState } from 'react';
import {
  Calendar,
  CalendarPlus,
  ExternalLink,
  Loader2,
  MapPin,
  Music,
  RefreshCw,
  Star,
} from 'lucide-react';
import type { TrackseerrConcertShow } from '@homelobby/shared';
import {
  fetchTrackseerrConcertsNearMe,
  fetchTrackseerrSavedConcerts,
  saveTrackseerrConcert,
  unsaveTrackseerrConcert,
  showCalendarUrl,
} from '../../../services/trackseerrApi';
import { formatConcertDate, formatLocation } from './concertFormat';

export interface TrackseerrConcertsTabProps {
  readonly active: boolean;
  readonly csrfToken: string | null;
  readonly userId: number | null;
  readonly onOpenAccount?: () => void;
}

export function TrackseerrConcertsTab({
  active,
  csrfToken,
  userId,
  onOpenAccount,
}: TrackseerrConcertsTabProps): JSX.Element {
  const [nearMe, setNearMe] = useState<TrackseerrConcertShow[]>([]);
  const [saved, setSaved] = useState<TrackseerrConcertShow[]>([]);
  const [locationConfigured, setLocationConfigured] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const loadConcerts = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const [nearRes, savedRes] = await Promise.all([
        fetchTrackseerrConcertsNearMe(),
        fetchTrackseerrSavedConcerts(),
      ]);
      setNearMe(nearRes.items);
      setLocationConfigured(nearRes.locationConfigured ?? true);
      setSaved(savedRes.items);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load concerts');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!active) {
      return;
    }
    void loadConcerts();
  }, [active, userId, loadConcerts]);

  const handleToggleSave = async (show: TrackseerrConcertShow): Promise<void> => {
    if (!csrfToken || togglingId) {
      return;
    }
    setTogglingId(show.id);
    setError(null);
    try {
      if (show.saved) {
        await unsaveTrackseerrConcert(show.id, csrfToken);
      } else {
        await saveTrackseerrConcert(show.id, csrfToken);
      }
      await loadConcerts();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to update saved concert');
    } finally {
      setTogglingId(null);
    }
  };

  const renderConcertCard = (show: TrackseerrConcertShow): JSX.Element => {
    const busy = togglingId === show.id;
    return (
      <div
        key={show.id}
        className="flex flex-col justify-between gap-3 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3 transition-colors hover:border-amber/40 hover:bg-[var(--bg-card-hover)]"
      >
        <div className="flex gap-3">
          <div className="h-16 w-16 shrink-0 overflow-hidden rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]">
            {show.imageUrl ? (
              <img
                src={show.imageUrl}
                alt={show.name}
                loading="lazy"
                decoding="async"
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center">
                <Music className="h-6 w-6 text-amber/60" aria-hidden="true" />
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-white">{show.name}</p>
                {show.artistName && (
                  <p className="truncate text-micro font-medium text-amber">{show.artistName}</p>
                )}
              </div>
              <button
                type="button"
                disabled={busy || !csrfToken}
                onClick={() => void handleToggleSave(show)}
                aria-label={show.saved ? `Unsave ${show.name}` : `Save ${show.name}`}
                title={show.saved ? 'Remove from saved shows' : 'Save show'}
                className={`tape-deck-btn h-7 w-7 shrink-0 p-0 ${
                  show.saved ? 'border-amber/60 text-amber' : 'text-[var(--text-secondary)]'
                }`}
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Star
                    className={`h-3.5 w-3.5 ${show.saved ? 'fill-amber text-amber' : ''}`}
                    aria-hidden="true"
                  />
                )}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-micro text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1">
                <Calendar className="h-3 w-3 text-amber/80" aria-hidden="true" />
                {formatConcertDate(show)}
              </span>
              {show.distanceKm !== null && (
                <span className="font-mono text-neutral-300">
                  {show.distanceKm.toFixed(1)} km
                </span>
              )}
            </div>

            <p className="flex items-center gap-1 truncate text-micro text-[var(--text-muted)]">
              <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{formatLocation(show)}</span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-2">
          <a
            href={showCalendarUrl(show.id)}
            download
            className="tape-deck-btn h-7 px-2.5 text-micro text-amber"
          >
            <CalendarPlus className="h-3 w-3" aria-hidden="true" />
            <span>Add to calendar</span>
          </a>
          {show.ticketUrl && (
            <a
              href={show.ticketUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="tape-deck-btn h-7 px-2.5 text-micro text-amber"
            >
              <span>Tickets</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-neutral-200">
            Concerts &amp; Live Shows
          </h2>
          <p className="text-micro text-[var(--text-secondary)]">
            Upcoming concerts near your location and your saved shows.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadConcerts()}
          disabled={loading}
          aria-label="Refresh concerts"
          className="tape-deck-btn h-8 px-2.5 text-micro"
        >
          <RefreshCw className={`h-3.5 w-3.5 text-amber ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-[4px] border border-status-error/40 bg-status-error/10 px-4 py-2.5 text-xs text-status-error"
        >
          {error}
        </div>
      )}

      {!locationConfigured && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-amber/40 bg-amber/10 p-4">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-white">Concert Location Not Configured</p>
            <p className="text-micro text-[var(--text-secondary)]">
              Set your city or postal code in Account &rarr; Music &amp; Concerts to discover nearby shows.
            </p>
          </div>
          {onOpenAccount && (
            <button
              type="button"
              onClick={onOpenAccount}
              className="tape-deck-btn h-8 px-3 text-micro text-amber"
            >
              Open Account &rarr; Music &amp; Concerts
            </button>
          )}
        </div>
      )}

      {/* Concerts Near Me */}
      <section aria-label="Concerts Near Me" className="space-y-3">
        <div className="flex items-center gap-2">
          <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-neutral-200">
            Concerts Near Me
          </h3>
          <span className="rounded-[3px] border border-line bg-card px-1.5 py-0.5 font-mono text-micro font-bold text-neutral-300">
            {nearMe.length}
          </span>
        </div>

        {loading && nearMe.length === 0 ? (
          <div className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 text-center text-xs text-[var(--text-secondary)]">
            Loading nearby concerts...
          </div>
        ) : nearMe.length === 0 ? (
          <div className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 text-center text-xs text-[var(--text-secondary)]">
            {locationConfigured
              ? 'No upcoming concerts found near your configured location.'
              : 'Configure your location to see concerts near you.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {nearMe.map(renderConcertCard)}
          </div>
        )}
      </section>

      {/* Saved Shows */}
      <section aria-label="Saved Shows" className="space-y-3">
        <div className="flex items-center gap-2">
          <h3 className="font-mono text-xs font-bold uppercase tracking-wider text-neutral-200">
            Saved Shows
          </h3>
          <span className="rounded-[3px] border border-line bg-card px-1.5 py-0.5 font-mono text-micro font-bold text-neutral-300">
            {saved.length}
          </span>
        </div>

        {saved.length === 0 ? (
          <div className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 text-center text-xs text-[var(--text-secondary)]">
            No saved shows yet. Star any concert above to save it here.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {saved.map(renderConcertCard)}
          </div>
        )}
      </section>
    </div>
  );
}
