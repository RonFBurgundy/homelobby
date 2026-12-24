import { useCallback, useEffect, useState } from 'react';
import { Mic2, Pencil, Star } from 'lucide-react';
import type { FavoriteArtistsResponse } from '@homelobby/shared';
import { fetchFavoriteArtists } from '../../services/accountApi';
import { ArtistPickerModal } from './ArtistPickerModal';

export interface FavoriteArtistsSectionProps {
  readonly csrfToken: string | null;
}

export function FavoriteArtistsSection({ csrfToken }: FavoriteArtistsSectionProps): JSX.Element | null {
  const [data, setData] = useState<FavoriteArtistsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    fetchFavoriteArtists()
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load favourite artists.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleClose = useCallback((): void => setPickerOpen(false), []);
  const handleSaved = useCallback((res: FavoriteArtistsResponse): void => {
    // The picker stays open for the genre and ListenBrainz steps; it closes itself through onClose.
    setData(res);
  }, []);

  if (data !== null && !data.configured) {
    return null;
  }

  return (
    <section className="rounded-[4px] border border-line-subtle bg-surface p-4 xl:col-span-2">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
          <Mic2 className="h-4 w-4 text-amber" aria-hidden="true" />
          Favourite artists
        </h2>
        <button
          type="button"
          onClick={() => setPickerOpen(true)}
          disabled={data === null}
          className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-micro text-amber disabled:opacity-50"
        >
          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          Edit favourite artists
        </button>
      </div>
      {error ? (
        <p
          role="alert"
          className="rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
        >
          {error}
        </p>
      ) : null}
      {data !== null && !data.accountLinked ? (
        <p className="mb-2 text-xs text-[var(--text-secondary)]">
          Your TrackSeerr account will be linked the next time you sign in.
        </p>
      ) : null}
      {data !== null && data.artists.length === 0 ? (
        <p className="text-xs text-[var(--text-muted)]">No favourite artists yet.</p>
      ) : null}
      {data !== null && data.artists.length > 0 ? (
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {data.artists.map((a) => (
            <li
              key={a.name}
              className="flex items-center gap-2 rounded-[3px] border border-line-subtle bg-card p-2"
            >
              {a.imageUrl ? (
                <img
                  src={a.imageUrl}
                  alt=""
                  loading="lazy"
                  className="h-8 w-8 shrink-0 rounded-full object-cover"
                />
              ) : (
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-obsidian text-ink-muted">
                  <Mic2 className="h-4 w-4" aria-hidden="true" />
                </span>
              )}
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-white">{a.name}</p>
                <p
                  className="flex items-center gap-0.5"
                  role="img"
                  aria-label={`${a.rating} out of 5 stars`}
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <Star
                      key={n}
                      className={`h-3 w-3 ${n <= a.rating ? 'fill-amber text-amber' : 'text-ink-muted'}`}
                      aria-hidden="true"
                    />
                  ))}
                </p>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      <ArtistPickerModal
        open={pickerOpen}
        csrfToken={csrfToken}
        initial={data?.artists ?? []}
        onClose={handleClose}
        onSaved={handleSaved}
      />
    </section>
  );
}
