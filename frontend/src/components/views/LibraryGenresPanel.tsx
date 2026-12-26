import { ArrowLeft, BookOpen, BookOpenText, Podcast as PodcastIcon } from 'lucide-react';
import type { LibraryGenre, LibraryGenreItem } from '@homelobby/shared';
import { withBookCoverSize } from '../../services';
import { AudiobookIcon } from '../media';
import { ArtCard, HorizontalRail, cardGridClass, useDensity } from '../ui';

export type LibraryGenreFormat = 'ebook' | 'audiobook' | 'comic' | 'podcast';

const FORMAT_COPY: Record<
  LibraryGenreFormat,
  {
    readonly aspect: 'book' | 'square';
    readonly plural: string;
    readonly genreNoun: string;
    readonly fallbackSubtitle: string;
  }
> = {
  ebook: {
    aspect: 'book',
    plural: 'books',
    genreNoun: 'eBook',
    fallbackSubtitle: 'Unknown author',
  },
  audiobook: {
    aspect: 'square',
    plural: 'audiobooks',
    genreNoun: 'audiobook',
    fallbackSubtitle: 'Unknown author',
  },
  comic: {
    aspect: 'book',
    plural: 'comics',
    genreNoun: 'comic',
    fallbackSubtitle: 'Unknown creator',
  },
  podcast: {
    aspect: 'square',
    plural: 'podcasts',
    genreNoun: 'podcast',
    fallbackSubtitle: 'Unknown host',
  },
};

function formatPlaceholderIcon(format: LibraryGenreFormat): JSX.Element {
  switch (format) {
    case 'audiobook':
      return <AudiobookIcon className="h-10 w-10 text-amber/60" aria-hidden="true" />;
    case 'comic':
      return <BookOpenText className="h-10 w-10 text-amber/60" aria-hidden="true" />;
    case 'podcast':
      return <PodcastIcon className="h-10 w-10 text-amber/60" aria-hidden="true" />;
    case 'ebook':
      return <BookOpen className="h-10 w-10 text-amber/60" aria-hidden="true" />;
  }
}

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
  readonly onOpenItem?: (item: LibraryGenreItem) => void;
}

/**
 * Renders indexed genres filtered by format as HorizontalRails, and when a genre is selected,
 * displays its denormalised items as cover ArtCards with a back affordance.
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
  onOpenItem,
}: LibraryGenresPanelProps): JSX.Element {
  const density = useDensity();
  const copy = FORMAT_COPY[format];
  const filteredGenres = genres.filter((genre) => genre.format === format);

  if (selectedGenre !== null) {
    const formatItems = items.filter((item) => item.format === format);
    return (
      <div>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-card px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="truncate text-sm font-semibold text-ink">
              {selectedGenre}
            </h2>
            {!itemsLoading && !itemsError && (
              <span className="rounded-ctl border border-line bg-surface px-1.5 py-0.5 font-mono text-micro font-bold text-ink/85">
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
            className="mb-4 rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
          >
            {itemsError}
          </div>
        )}

        {itemsLoading ? (
          <div className="rounded-card border border-line bg-card p-6 text-center text-xs text-ink-secondary">
            Loading {selectedGenre}…
          </div>
        ) : formatItems.length === 0 ? (
          <div className="rounded-card border border-line bg-card p-6 text-center text-xs text-ink-secondary">
            No {copy.plural} found in {selectedGenre}.
          </div>
        ) : (
          <div className={cardGridClass(density, 'poster')}>
            {formatItems.map((item, index) => {
              const imageUrl =
                format === 'ebook' ? withBookCoverSize(item.coverUrl, 'thumb') : item.coverUrl;
              const subtitle = item.authors.join(', ') || copy.fallbackSubtitle;
              const onOpen = onOpenItem ? () => onOpenItem(item) : undefined;
              return (
                <ArtCard
                  key={`${item.format}-${item.externalId}`}
                  aspect={copy.aspect}
                  imageUrl={imageUrl}
                  imageAlt={`Cover for ${item.title}`}
                  placeholderIcon={formatPlaceholderIcon(format)}
                  title={item.title}
                  subtitle={subtitle}
                  priority={index < 8}
                  onOpen={onOpen}
                />
              );
            })}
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
          className="rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
        >
          {error}
        </div>
      )}

      {loading && filteredGenres.length === 0 ? (
        <div className="rounded-card border border-line bg-card p-6 text-center text-xs text-ink-secondary">
          Loading genres…
        </div>
      ) : filteredGenres.length === 0 ? (
        <div className="rounded-card border border-line bg-card p-6 text-center text-xs text-ink-secondary">
          No {copy.genreNoun} genres indexed yet.
        </div>
      ) : (
        <div className="space-y-6">
          {filteredGenres.map((genre) => (
            <HorizontalRail key={genre.name} title={genre.name} count={genre.itemCount}>
              <button
                type="button"
                onClick={() => onSelectGenre(genre.name)}
                aria-label={`Browse ${genre.name} (${genre.itemCount})`}
                className="group flex w-48 shrink-0 flex-col justify-between rounded-card border border-line-subtle bg-card p-3 text-left transition-colors hover:border-amber/45 hover:bg-card-hover focus:outline-none focus-visible:ring-1 focus-visible:ring-amber"
              >
                <span className="line-clamp-2 text-xs font-semibold text-ink">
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
