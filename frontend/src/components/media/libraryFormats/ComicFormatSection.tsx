import { useState } from 'react';
import { BookOpenText, ChevronDown, Download } from 'lucide-react';
import type { ComicItem } from '@homelobby/shared';
import { safeHref } from '../../../lib';
import { comicBookFacts, comicBookNumberLabel } from '../../views/comics/comicFormat';
import { FormatRow } from './FormatRow';
import type { LibraryFormatContext } from './registry';

interface ComicSectionProps {
  readonly item: ComicItem;
  readonly ctx: LibraryFormatContext;
}

/** One row per comic series: a single book downloads directly, a longer series expands to a book list. */
export function ComicFormatSection({ item, ctx }: ComicSectionProps): JSX.Element {
  const [open, setOpen] = useState<boolean>(false);
  const single = item.books.length === 1 ? item.books[0] : undefined;
  const meta = `${item.totalBooks} ${item.totalBooks === 1 ? 'book' : 'books'}`;
  const truncated = item.totalBooks > item.books.length;

  return (
    <div className="flex flex-col gap-1.5">
      <FormatRow label="Comic" icon={BookOpenText} meta={meta} saveLabel="Save" save={ctx.save ?? null}>
        {single ? (
          (() => {
            const singleHref = safeHref(single.downloadUrl);
            return singleHref ? (
              <a
                href={singleHref}
                download
                onClick={ctx.onDownloadClick}
                className="tape-deck-btn h-9 px-3.5 text-xs text-amber"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download</span>
              </a>
            ) : (
              <span className="text-xs text-ink-muted">Unavailable</span>
            );
          })()
        ) : item.books.length > 1 ? (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            className="tape-deck-btn h-9 px-3.5 text-xs text-amber"
          >
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
            <span>{open ? 'Hide books' : 'Show books'}</span>
          </button>
        ) : null}
      </FormatRow>
      {open ? (
        <ul aria-label="Comic books" className="space-y-1 pl-2">
          {item.books.map((book) => {
            const number = comicBookNumberLabel(book.number);
            const facts = comicBookFacts(book);
            return (
              <li
                key={book.id}
                className="flex items-center justify-between gap-3 rounded-ctl border border-line-subtle bg-card px-3 py-1.5"
              >
                <span className="min-w-0 truncate text-xs text-ink">
                  {number ? <span className="mr-1.5 font-mono text-amber">{number}</span> : null}
                  {book.title}
                  {facts.length > 0 ? (
                    <span className="ml-2 font-mono text-micro text-ink-muted">{facts.join(' · ')}</span>
                  ) : null}
                </span>
                {(() => {
                  const downloadHref = safeHref(book.downloadUrl);
                  return downloadHref ? (
                    <a
                      href={downloadHref}
                      download
                      aria-label={`Download ${book.title}`}
                      onClick={ctx.onDownloadClick}
                      className="tape-deck-btn inline-flex h-8 shrink-0 items-center gap-1.5 px-3 text-xs text-amber"
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Download</span>
                    </a>
                  ) : (
                    <span className="text-xs text-ink-muted">Unavailable</span>
                  );
                })()}
              </li>
            );
          })}
          {truncated ? (
            <li className="px-1 text-micro text-ink-muted">
              Showing the first {item.books.length} books. Open the Comics page for the full list.
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
