import { ArrowLeft, BookOpen } from 'lucide-react';
import type { LibraryGenre, LibraryGenreItem } from '@homelobby/shared';
import { AudiobookIcon } from '../media';
import { ArtCard, HorizontalRail, cardGridClass, useDensity } from '../ui';

export type LibraryGenreFormat = 'ebook' | 'audiobook';

export interface LibraryGenresPanelProps {
  readonly format: LibraryGenreFormat;
  readonly genres: readonly LibraryGenre[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly selectedGenre: string | null;
  readonly items: readonly LibraryGenreItem[];
  readonly itemsLoading: boolean;
  readonly itemsError: string | null;
  readonly onSelectGenre: (genre: string) => void;
  readonly onBack: () => void;
}

/**
 * Renders indexed genres filtered by format as HorizontalRails, and when a genre is selected,
 * displays its denormalised items as simple cover ArtCards with a back affordance.
 */
export function LibraryGenresPanel({
  format,
  genres,
  loading,
  error,
  selectedGenre,
  items,
  itemsLoading,
  itemsError,
  onSelectGenre,
  onBack,
}: LibraryGenresPanelProps): JSX.Element {
  const density = useDensity();
  const isAudiobook = format === 'audiobook';
  const filteredGenres = genres.filter((genre) => genre.format === format);

  if (selectedGenre !== null) {
    const formatItems = items.filter((item) => item.format === format);
    return (
      <div>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="truncate text-sm font-semibold text-[var(--text-primary)]">
              {selectedGenre}
            </h2>
            {!itemsLoading && !itemsError && (
              <span className="rounded-[3px] border border-line bg-surface px-1.5 py-0.5 font-mono text-micro font-bold text-neutral-300">
                {formatItems.length}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onBack}
            className="tape-deck-btn h-8 shrink-0 whitespace-nowrap px-3 text-micro text-amber"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Genres</span>
          </button>
        </div>

        {itemsError && (
          <div
            role="alert"
            className="mb-4 rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
          >
            {itemsError}
          </div>
        )}

        {itemsLoading ? (
          <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center text-xs text-[var(--text-secondary)]">
            Loading {selectedGenre}...
          </div>
        ) : formatItems.length === 0 ? (
          <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center text-xs text-[var(--text-secondary)]">
            No {isAudiobook ? 'audiobooks' : 'books'} found in {selectedGenre}.
          </div>
        ) : (
          <div className={cardGridClass(density, 'poster')}>
            {formatItems.map((item) => (
              <ArtCard
                key={`${item.format}-${item.externalId}`}
                aspect={isAudiobook ? 'square' : 'book'}
                imageUrl={item.coverUrl}
                imageAlt={`Cover for ${item.title}`}
                placeholderIcon={
                  isAudiobook ? (
                    <AudiobookIcon className="h-10 w-10 text-amber/60" aria-hidden="true" />
                  ) : (
                    <BookOpen className="h-10 w-10 text-amber/60" aria-hidden="true" />
                  )
                }
                title={item.title}
                subtitle={item.authors.join(', ') || 'Unknown Author'}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && (
        <div
          role="alert"
          className="rounded-[3px] border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
        >
          {error}
        </div>
      )}

      {loading && filteredGenres.length === 0 ? (
        <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center text-xs text-[var(--text-secondary)]">
          Loading genres...
        </div>
      ) : filteredGenres.length === 0 ? (
        <div className="rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-6 text-center text-xs text-[var(--text-secondary)]">
          No {isAudiobook ? 'audiobook' : 'eBook'} genres indexed yet.
        </div>
      ) : (
        <div className="space-y-6">
          {filteredGenres.map((genre) => (
            <HorizontalRail key={genre.name} title={genre.name} count={genre.itemCount}>
              <button
                type="button"
                onClick={() => onSelectGenre(genre.name)}
                aria-label={`Browse ${genre.name} (${genre.itemCount})`}
                className="group flex w-48 shrink-0 flex-col justify-between rounded-[4px] border border-line-subtle bg-card p-3 text-left transition-colors hover:border-amber/45 hover:bg-card-hover focus:outline-none focus-visible:ring-1 focus-visible:ring-amber"
              >
                <span className="line-clamp-2 text-xs font-semibold text-white">
                  {genre.name}
                </span>
                <span className="mt-2 font-mono text-micro text-amber">
                  {genre.itemCount} {genre.itemCount === 1 ? 'title' : 'titles'}
                </span>
              </button>
            </HorizontalRail>
          ))}
        </div>
      )}
    </div>
  );
}
