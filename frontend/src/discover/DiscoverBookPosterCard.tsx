import { BookOpen, Star } from 'lucide-react';
import type { BookDiscoverItem } from '@homelobby/shared';
import { ArtCard, StatusChip, StatusLed } from '../components/ui';
import { withBookCoverSize } from '../services';

export interface DiscoverBookPosterCardProps {
  readonly book: BookDiscoverItem;
  readonly hasEbook?: boolean;
  readonly hasAudiobook?: boolean;
  readonly canRequest?: boolean;
  readonly priority?: boolean;
  readonly onOpen: (book: BookDiscoverItem) => void;
}

export function DiscoverBookPosterCard({
  book,
  hasEbook = false,
  hasAudiobook = false,
  priority = false,
  onOpen,
}: DiscoverBookPosterCardProps): JSX.Element {
  const coverUrl = withBookCoverSize(book.coverUrl, 'thumb');

  const statusLed =
    hasEbook && hasAudiobook ? (
      <StatusLed state="available" label="In ebook and audiobook library" />
    ) : hasEbook ? (
      <StatusLed state="available" label="In ebook library" />
    ) : hasAudiobook ? (
      <StatusLed state="available" label="In audiobook library" />
    ) : undefined;

  const meta =
    book.year !== null || book.rating !== null ? (
      <div className="mt-0.5 flex items-center gap-2 font-mono text-micro">
        {book.year !== null ? <span>{book.year}</span> : null}
        {book.rating !== null ? (
          <span className="inline-flex items-center gap-0.5 text-amber">
            <Star className="h-2.5 w-2.5 fill-amber text-amber" aria-hidden="true" />
            <span>{book.rating.toFixed(1)}</span>
          </span>
        ) : null}
      </div>
    ) : undefined;

  return (
    <ArtCard
      aspect="book"
      imageUrl={coverUrl}
      imageAlt={`Cover for ${book.title}`}
      placeholderIcon={<BookOpen className="h-10 w-10 text-amber/60" aria-hidden="true" />}
      title={book.title}
      subtitle={book.authors.join(', ') || 'Unknown author'}
      meta={meta}
      tag={hasAudiobook ? <StatusChip tone="success" label="AUDIOBOOK" /> : undefined}
      status={statusLed}
      priority={priority}
      onOpen={() => onOpen(book)}
    />
  );
}
