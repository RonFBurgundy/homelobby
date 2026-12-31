import { Fragment, useState, type ReactNode } from 'react';
import { BookOpen, Clock, Layers, Star } from 'lucide-react';
import type { AudiobookItem, BookDiscoverItem, BookItem } from '@homelobby/shared';
import { personRef, splitPersonNames, type DetailRef } from '../../../detail';
import { formatDateLabel } from '../../../lib';
import { AudiobookCover, formatAudiobookDuration } from '../AudiobookCoverCard';
import { AudiobookIcon } from '../AudiobookIcon';
import { BookCover } from '../BookCoverCard';
import { cleanDescription } from '../descriptionText';
import type { TitleSeries } from './series';

export interface BookTitleHeaderProps {
  readonly title: string;
  readonly authors: readonly string[];
  readonly catalogue: BookDiscoverItem | null;
  readonly ebook: BookItem | null;
  readonly audiobook: AudiobookItem | null;
  /** True when the window was opened from a library audiobook (its cover leads). */
  readonly audiobookSeed: boolean;
  readonly series?: TitleSeries | null;
  readonly openDetail: ((ref: DetailRef) => void) | null | undefined;
  /** Request status chips. */
  readonly statusChips: ReactNode;
  /** The window's tool row. */
  readonly actions: ReactNode;
  /** Extra controls below the description (the request note). */
  readonly children?: ReactNode;
}

const TAG_CLASS =
  'rounded-ctl border border-line bg-card px-2 py-0.5 text-micro uppercase tracking-wider text-ink-secondary';

function providerLabel(provider: BookDiscoverItem['provider']): string {
  return provider === 'hardcover' ? 'Hardcover' : 'Open Library';
}

/** Cover, title, people, facts, tool row and description: the same for every entry point. */
export function BookTitleHeader(props: BookTitleHeaderProps): JSX.Element {
  const { title, authors, catalogue, ebook, audiobook, audiobookSeed, openDetail } = props;
  const [coverFailed, setCoverFailed] = useState<boolean>(false);

  const narrators = splitPersonNames(audiobook?.narrators ?? []);
  const duration = audiobook ? formatAudiobookDuration(audiobook.durationSeconds) : null;
  const chapters = audiobook?.numChapters ?? null;
  const series = props.series ?? null;
  const tags = [...new Set([...(ebook?.categories ?? []), ...(audiobook?.genres ?? [])])];
  const published =
    catalogue?.year != null
      ? String(catalogue.year)
      : ebook?.published
        ? formatDateLabel(ebook.published)
        : (audiobook?.publishedYear ?? null);
  const description =
    catalogue?.description ||
    (ebook ? cleanDescription(ebook.summary, ebook.title) : null) ||
    (audiobook ? cleanDescription(audiobook.description, audiobook.title) : null);

  const catalogueCover = catalogue?.coverUrl && !coverFailed ? catalogue.coverUrl : null;
  const squareCover = catalogueCover === null && audiobook !== null && (audiobookSeed || !ebook);

  const personButton = (
    name: string,
    kind: 'book-authors' | 'audiobook-narrators',
    className: string,
  ): JSX.Element => (
    <button
      type="button"
      aria-label={`Open ${name}`}
      onClick={() => openDetail?.(personRef(kind, encodeURIComponent(name)))}
      className={`text-left text-xs underline underline-offset-2 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber ${className}`}
    >
      {name}
    </button>
  );

  return (
    <div className="flex flex-col gap-5 sm:flex-row">
      <div
        className={`mx-auto ${squareCover ? 'aspect-square' : 'aspect-[2/3]'} w-40 shrink-0 overflow-hidden rounded-card border border-line bg-card sm:mx-0`}
      >
        {catalogueCover !== null ? (
          <img
            src={catalogueCover}
            alt={`Cover for ${title}`}
            loading="lazy"
            decoding="async"
            onError={() => setCoverFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : squareCover && audiobook ? (
          <AudiobookCover coverUrl={audiobook.coverUrl} title={audiobook.title} />
        ) : ebook ? (
          <BookCover
            bookId={ebook.id}
            title={ebook.title}
            hasCover={ebook.hasCover}
            size="full"
            priority
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-elevated text-ink-muted">
            <BookOpen className="h-10 w-10 text-amber/60" aria-hidden="true" />
          </div>
        )}
      </div>

      <div className="min-w-0 flex-1 space-y-3">
        <div>
          <h4 className="text-base font-semibold text-ink">{title}</h4>
          {audiobook?.subtitle && (
            <p className="mt-0.5 text-xs text-ink-secondary">{audiobook.subtitle}</p>
          )}
          <p className="mt-0.5 text-xs text-amber">
            {authors.length > 0
              ? authors.map((author, idx) => (
                  <Fragment key={`${author}-${idx}`}>
                    {idx > 0 && ', '}
                    {personButton(
                      author,
                      'book-authors',
                      'text-amber decoration-amber/40 hover:text-ink hover:decoration-amber',
                    )}
                  </Fragment>
                ))
              : 'Unknown author'}
          </p>
          {narrators.length > 0 && (
            <p className="mt-0.5 flex flex-wrap items-center gap-x-1 text-xs text-ink-secondary">
              <AudiobookIcon className="h-3 w-3 shrink-0 text-ink-muted" aria-hidden="true" />
              <span>
                Narrated by{' '}
                {narrators.map((narrator, idx) => (
                  <Fragment key={`${narrator}-${idx}`}>
                    {idx > 0 && ', '}
                    {personButton(
                      narrator,
                      'audiobook-narrators',
                      'text-ink-secondary decoration-line hover:text-amber hover:decoration-amber',
                    )}
                  </Fragment>
                ))}
              </span>
            </p>
          )}
          {published && <p className="mt-0.5 text-micro text-ink-muted">Published {published}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {audiobook && (
            <span className="rounded-ctl border border-status-success/40 bg-status-success/10 px-1.5 py-0.5 font-mono text-micro uppercase tracking-wider text-status-success">
              AUDIOBOOK
            </span>
          )}
          {catalogue?.rating != null && (
            <span className="inline-flex items-center gap-1 rounded-ctl border border-amber/50 bg-obsidian px-2 py-0.5 font-mono text-micro text-amber">
              <Star className="h-3 w-3 fill-amber text-amber" aria-hidden="true" />
              <span>{catalogue.rating.toFixed(1)}</span>
            </span>
          )}
          {series && (
            <span className="inline-flex items-center gap-1 rounded-ctl border border-amber/40 bg-amber/10 px-1.5 py-0.5 text-micro text-amber">
              <Layers className="h-3 w-3" aria-hidden="true" />
              <span>
                {series.position === null ? series.name : `${series.name} #${series.position}`}
              </span>
            </span>
          )}
          {catalogue && (
            <span className="rounded-ctl border border-line bg-elevated px-2 py-0.5 font-mono text-micro uppercase tracking-wider text-ink-secondary">
              {providerLabel(catalogue.provider)}
            </span>
          )}
          {duration && (
            <span className="inline-flex items-center gap-1 font-mono text-micro text-ink-secondary">
              <Clock className="h-3 w-3 text-amber" aria-hidden="true" />
              <span>{duration}</span>
            </span>
          )}
          {chapters !== null && chapters > 0 && (
            <span className="inline-flex items-center gap-1 font-mono text-micro text-ink-secondary">
              <BookOpen className="h-3 w-3 text-amber" aria-hidden="true" />
              <span>
                {chapters} {chapters === 1 ? 'chapter' : 'chapters'}
              </span>
            </span>
          )}
          {tags.map((tag) => (
            <span key={tag} className={TAG_CLASS}>
              {tag}
            </span>
          ))}
          {props.statusChips}
        </div>

        {props.actions}

        {description ? (
          <p className="whitespace-pre-line text-xs leading-relaxed text-ink-secondary">
            {description}
          </p>
        ) : (
          <p className="text-xs text-ink-muted">No description available.</p>
        )}

        {props.children}
      </div>
    </div>
  );
}
