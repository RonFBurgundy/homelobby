import { X } from 'lucide-react';
import { GenreSearch } from './GenreSearch';
import { useTasteGenres } from './useTasteGenres';

export interface TasteGenresSectionProps {
  readonly csrfToken: string | null;
  readonly userId: number | null;
  /** Change it to reload after another control stored new choices. */
  readonly refreshKey?: number;
  /** Called after a change was stored. */
  readonly onSaved?: () => void;
}

const HEADING = 'font-mono text-micro font-bold uppercase tracking-wider text-ink-secondary';

/** Liked and hidden genres, with a search to add any other. Every change is reversible. */
export function TasteGenresSection({
  csrfToken,
  userId,
  refreshKey = 0,
  onSaved,
}: TasteGenresSectionProps): JSX.Element {
  const { settings, noSource, loadError, saving, setGenre } = useTasteGenres(
    csrfToken,
    userId,
    refreshKey,
    onSaved,
  );
  const disabled = settings === null || saving || csrfToken === null;

  if (noSource) {
    return (
      <p className="text-xs text-ink-secondary">
        Genres can be picked once a taste source is set up for your account.
      </p>
    );
  }

  const chips = (
    genres: readonly string[],
    empty: string,
    action: string,
    content: JSX.Element | string,
  ): JSX.Element =>
    genres.length === 0 ? (
      <p className="text-xs text-ink-muted">{empty}</p>
    ) : (
      <ul className="flex flex-wrap gap-2">
        {genres.map((genre) => (
          <li
            key={genre}
            className="inline-flex items-center gap-1 rounded-ctl border border-line bg-card pl-2.5 text-xs text-ink"
          >
            {genre}
            <button
              type="button"
              disabled={disabled}
              onClick={() => void setGenre(genre, 'none')}
              aria-label={`${action} ${genre}`}
              className="inline-flex h-9 min-w-9 items-center justify-center px-2 text-micro uppercase text-ink-secondary hover:text-amber disabled:opacity-50"
            >
              {content}
            </button>
          </li>
        ))}
      </ul>
    );

  return (
    <div className="space-y-4">
      {loadError ? (
        <p role="alert" className="text-xs text-status-error">
          {loadError}
        </p>
      ) : null}
      {settings === null && !loadError ? (
        <p className="text-xs text-ink-secondary">Loading…</p>
      ) : null}
      {settings ? (
        <>
          <section aria-label="Liked genres" className="space-y-2">
            <h3 className={HEADING}>Liked</h3>
            {chips(
              settings.likedGenres,
              'No liked genres yet. Search below to add one.',
              'Remove',
              <X className="h-3.5 w-3.5" aria-hidden="true" />,
            )}
          </section>
          <section aria-label="Hidden genres" className="space-y-2">
            <h3 className={HEADING}>Hidden</h3>
            {chips(settings.hiddenGenres, 'No hidden genres.', 'Unhide', 'Unhide')}
          </section>
          <GenreSearch
            disabled={disabled}
            liked={settings.likedGenres}
            onPick={(name, target) => void setGenre(name, target)}
          />
        </>
      ) : null}
    </div>
  );
}
