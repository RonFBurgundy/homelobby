import type { ReactNode } from 'react';
import { BookOpen } from 'lucide-react';
import type { BookRequestKind, BookSearchResult } from '@homelobby/shared';
import { withBookCoverSize } from '../../services/api';
import { ArtCard, StatusChip, type ArtCardProps } from '../ui';
import { AudiobookIcon } from './AudiobookIcon';

export interface RequestableBookCardProps {
  readonly book: BookSearchResult;
  readonly kind?: BookRequestKind;
  readonly tagLabel?: string;
  readonly status?: ReactNode;
  readonly onOpen?: () => void;
  readonly priority?: boolean;
  readonly className?: string;
}

/** Builds shared `ArtCard` props for a requestable book search result. */
export function buildRequestableBookCardProps({
  book,
  kind = 'ebook',
  tagLabel,
  status,
  onOpen,
  priority = false,
  className,
}: RequestableBookCardProps): ArtCardProps {
  const isAudiobook = kind === 'audiobook';
  const authorText = book.authors.length > 0 ? book.authors.join(', ') : 'Unknown author';
  const coverUrl = withBookCoverSize(book.coverUrl, 'thumb');

  return {
    aspect: 'book',
    imageUrl: coverUrl,
    imageAlt: `Cover for ${book.title}`,
    placeholderIcon: isAudiobook ? (
      <AudiobookIcon className="h-8 w-8 text-amber/60" aria-hidden="true" />
    ) : (
      <BookOpen className="h-8 w-8 text-amber/60" aria-hidden="true" />
    ),
    title: book.title,
    subtitle: authorText,
    meta:
      book.publishYear !== null ? (
        <p className="font-mono text-micro">{book.publishYear}</p>
      ) : undefined,
    tag: <StatusChip tone="neutral" label={tagLabel ?? (isAudiobook ? 'Audio' : 'Ebook')} />,
    status,
    onOpen,
    priority,
    className,
  };
}

/** Shared cover card for a requestable book search result. */
export function RequestableBookCard(props: RequestableBookCardProps): JSX.Element {
  return <ArtCard {...buildRequestableBookCardProps(props)} />;
}
