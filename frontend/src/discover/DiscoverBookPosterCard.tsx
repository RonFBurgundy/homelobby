import { BookOpen, Star } from 'lucide-react';
import type { BookDiscoverItem } from '@homelobby/shared';
import { withBookCoverSize } from '../services';

export interface DiscoverBookPosterCardProps {
  readonly book: BookDiscoverItem;
  readonly hasAudiobook?: boolean;
  readonly priority?: boolean;
  readonly onOpen: (book: BookDiscoverItem) => void;
}

export function DiscoverBookPosterCard({
  book,
  hasAudiobook = false,
  priority = false,
  onOpen,
}: DiscoverBookPosterCardProps): JSX.Element {
  const coverUrl = withBookCoverSize(book.coverUrl, 'thumb');
  return (
    <article className="group relative snap-start flex flex-col overflow-hidden rounded-card border border-line bg-card transition-colors hover:border-line-hover hover:bg-card-hover">
      <button
        type="button"
        onClick={() => onOpen(book)}
        className="flex flex-1 flex-col text-left focus:outline-none focus-visible:ring-1 focus-visible:ring-amber"
      >
        <div className="relative aspect-[2/3] w-full overflow-hidden border-b border-line-subtle bg-surface">
          {coverUrl ? (
            <img
              src={coverUrl}
              alt={`Cover for ${book.title}`}
              loading={priority ? 'eager' : 'lazy'}
              fetchpriority={priority ? 'high' : undefined}
              decoding="async"
              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-elevated text-ink-muted">
              <BookOpen className="h-10 w-10 text-amber/60" aria-hidden="true" />
            </div>
          )}
          {hasAudiobook && (
            <span className="absolute left-1.5 top-1.5 rounded-ctl border border-status-success/40 bg-obsidian/90 px-1.5 py-0.5 font-mono text-micro uppercase tracking-wider text-status-success">
              AUDIOBOOK
            </span>
          )}
          {book.rating !== null && (
            <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-ctl border border-amber/50 bg-obsidian/90 px-1.5 py-0.5 font-mono text-micro text-amber">
              <Star className="h-2.5 w-2.5 fill-amber text-amber" aria-hidden="true" />
              <span>{book.rating.toFixed(1)}</span>
            </span>
          )}
          {book.year !== null && (
            <span className="absolute bottom-1.5 left-1.5 rounded-ctl border border-line bg-obsidian/90 px-1.5 py-0.5 font-mono text-micro text-ink/85">
              {book.year}
            </span>
          )}
        </div>
        <div className="flex flex-1 flex-col justify-between gap-1 p-2.5">
          <div className="min-w-0">
            <h2 className="line-clamp-2 text-xs font-semibold text-ink">
              {book.title}
            </h2>
            <p className="mt-0.5 truncate text-micro text-ink-secondary">
              {book.authors.join(', ') || 'Unknown author'}
            </p>
          </div>
        </div>
      </button>
    </article>
  );
}
