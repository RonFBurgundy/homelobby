import { useState } from 'react';
import { Bookmark, BookOpen } from 'lucide-react';
import type { BookItem } from '@homelobby/shared';
import { getBookCoverUrl } from '../../services';
import { ArtCard, StatusChip, ToolButton } from '../ui';

export interface BookCoverProps {
  readonly bookId: number;
  readonly title: string;
  readonly hasCover: boolean;
  readonly className?: string;
}

export function BookCover({
  bookId,
  title,
  hasCover,
  className = '',
}: BookCoverProps): JSX.Element {
  const [failed, setFailed] = useState<boolean>(false);

  if (!hasCover || failed) {
    return (
      <div
        className={`flex h-full w-full items-center justify-center bg-[var(--bg-surface-elevated)] text-[var(--text-muted)] ${className}`}
      >
        <BookOpen className="h-10 w-10 text-amber/60" aria-hidden="true" />
      </div>
    );
  }

  return (
    <img
      src={getBookCoverUrl(bookId)}
      alt={`Cover for ${title}`}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={`h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03] ${className}`}
    />
  );
}

export interface BookCoverCardProps {
  readonly book: BookItem;
  readonly onOpen: (book: BookItem) => void;
  readonly saved?: boolean;
  readonly onToggleBookmark?: (book: BookItem) => void;
  readonly bookmarkBusy?: boolean;
  readonly showFormats?: boolean;
  readonly className?: string;
}

/**
 * Shared Calibre-Web book cover card (2:3 cover, saved badge, title, authors, optional format chips & Save toggle).
 */
export function BookCoverCard({
  book,
  onOpen,
  saved = false,
  onToggleBookmark,
  bookmarkBusy = false,
  showFormats = true,
  className = '',
}: BookCoverCardProps): JSX.Element {
  return (
    <ArtCard
      aspect="book"
      imageUrl={book.hasCover ? getBookCoverUrl(book.id) : null}
      imageAlt={`Cover for ${book.title}`}
      placeholderIcon={<BookOpen className="h-10 w-10 text-amber/60" aria-hidden="true" />}
      title={book.title}
      subtitle={book.authors.join(', ') || 'Unknown Author'}
      tag={
        showFormats && book.formats.length > 0 ? (
          <>
            {book.formats.map((fmt) => (
              <StatusChip key={fmt.format} tone="neutral" label={fmt.format} />
            ))}
          </>
        ) : undefined
      }
      status={
        saved ? (
          <span
            role="img"
            aria-label="Saved"
            title="Saved"
            className="inline-flex rounded-full bg-obsidian/90 p-1"
          >
            <Bookmark className="h-3.5 w-3.5 fill-current text-amber" aria-hidden="true" />
          </span>
        ) : undefined
      }
      tools={
        onToggleBookmark ? (
          <ToolButton
            icon={<Bookmark className={saved ? 'fill-current text-amber' : undefined} />}
            label={saved ? 'Saved' : 'Save'}
            ariaLabel={saved ? 'Remove from saved' : 'Save book'}
            ariaPressed={saved}
            variant={saved ? 'accent' : 'default'}
            disabled={bookmarkBusy}
            onClick={() => onToggleBookmark(book)}
          />
        ) : undefined
      }
      onOpen={() => onOpen(book)}
      className={className}
    />
  );
}
