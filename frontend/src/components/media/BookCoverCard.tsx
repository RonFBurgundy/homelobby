import { useState } from 'react';
import { Bookmark, BookOpen } from 'lucide-react';
import type { BookItem } from '@homelobby/shared';
import { useInViewOnce } from '../../hooks';
import { getBookCoverUrl, type BookCoverSize } from '../../services';
import { ArtCard, StatusChip, ToolButton } from '../ui';

export interface BookCoverProps {
  readonly bookId: number;
  readonly title: string;
  readonly hasCover: boolean;
  readonly size?: BookCoverSize;
  readonly priority?: boolean;
  readonly className?: string;
}

export function BookCover({
  bookId,
  title,
  hasCover,
  size = 'full',
  priority = false,
  className = '',
}: BookCoverProps): JSX.Element {
  const [failed, setFailed] = useState<boolean>(false);
  const [coverRef, inView] = useInViewOnce<HTMLDivElement>({ disabled: priority });
  const shouldLoad = priority || inView;

  if (!hasCover || failed || !shouldLoad) {
    return (
      <div
        ref={coverRef}
        className={`flex h-full w-full items-center justify-center bg-elevated text-ink-muted ${className}`}
      >
        <BookOpen className="h-10 w-10 text-amber/60" aria-hidden="true" />
      </div>
    );
  }

  return (
    <img
      src={getBookCoverUrl(bookId, size)}
      alt={`Cover for ${title}`}
      loading={priority ? 'eager' : 'lazy'}
      fetchpriority={priority ? 'high' : undefined}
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
  readonly size?: BookCoverSize;
  readonly priority?: boolean;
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
  size = 'thumb',
  priority = false,
  className = '',
}: BookCoverCardProps): JSX.Element {
  return (
    <ArtCard
      aspect="book"
      imageUrl={book.hasCover ? getBookCoverUrl(book.id, size) : null}
      imageAlt={`Cover for ${book.title}`}
      placeholderIcon={<BookOpen className="h-10 w-10 text-amber/60" aria-hidden="true" />}
      title={book.title}
      subtitle={book.authors.join(', ') || 'Unknown author'}
      priority={priority}
      tag={
        showFormats && book.formats.length > 0 ? (
          <>
            {book.formats.map((fmt) => (
              <StatusChip key={fmt.format} tone="neutral" label={fmt.format} />
            ))}
          </>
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
