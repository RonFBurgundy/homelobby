import { BookOpen, Download, Mail, Send } from 'lucide-react';
import type { BookItem } from '@homelobby/shared';
import {
  deleteBookBookmark,
  fetchBookActivity,
  getBookDownloadUrl,
  saveBookBookmark,
} from '../../../services';
import { FormatRow } from './FormatRow';
import type { LibraryFormatContext, LibrarySaveControl } from './registry';
import { useSelfManagedSave } from './useSelfManagedSave';

interface EbookSectionProps {
  readonly book: BookItem;
  readonly ctx: LibraryFormatContext;
}

function useEbookSave(book: BookItem, ctx: LibraryFormatContext): LibrarySaveControl | null {
  const own = useSelfManagedSave({
    // The host owns the opened entry's state; a fetched entry manages its own.
    csrfToken: ctx.save ? null : ctx.csrfToken,
    entryKey: ctx.save ? 'host' : `ebook:${book.id}`,
    errorLabel: 'book bookmark',
    load: async () => {
      if (ctx.save) {
        return false;
      }
      const activity = await fetchBookActivity();
      return activity.bookmarks.some((bookmark) => bookmark.bookId === book.id);
    },
    toggle: async (currentlySaved, csrfToken) => {
      if (currentlySaved) {
        await deleteBookBookmark(book.id, csrfToken);
        return;
      }
      await saveBookBookmark(
        {
          bookId: book.id,
          title: book.title,
          authors: book.authors,
          hasCover: book.hasCover,
          formats: [...book.formats],
        },
        csrfToken,
      );
    },
  });
  return ctx.save ?? own;
}

export function EbookFormatSection({ book, ctx }: EbookSectionProps): JSX.Element {
  const save = useEbookSave(book, ctx);
  const hasSendableFormats = book.formats.length > 0;
  const canSend =
    ctx.smtpConfigured === true &&
    hasSendableFormats &&
    (ctx.ereaderCount ?? 0) > 0 &&
    ctx.onSendToEreader !== undefined;
  const showManageEreaders =
    ctx.smtpConfigured === true &&
    hasSendableFormats &&
    (ctx.ereaderCount ?? 0) === 0 &&
    ctx.onOpenAccount !== undefined;

  return (
    <FormatRow label="Ebook" icon={BookOpen} saveLabel="Save Book" save={save}>
      {canSend && (
        <button
          type="button"
          disabled={ctx.sending}
          onClick={() => ctx.onSendToEreader?.(book)}
          className="tape-deck-btn h-9 px-3.5 text-xs text-amber"
        >
          <Send className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{ctx.sending ? 'Sending...' : 'Send to e-Reader'}</span>
        </button>
      )}
      {showManageEreaders && (
        <button
          type="button"
          onClick={() => ctx.onOpenAccount?.()}
          className="tape-deck-btn h-9 px-3.5 text-xs text-amber"
        >
          <Mail className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Manage e-Readers</span>
        </button>
      )}
      {hasSendableFormats ? (
        book.formats.map((fmt) => (
          <a
            key={fmt.format}
            href={getBookDownloadUrl(book.id, fmt.format, {
              title: book.title,
              authors: book.authors,
            })}
            download
            onClick={ctx.onDownloadClick}
            className="tape-deck-btn h-9 px-3.5 text-xs text-amber"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{fmt.format.toUpperCase()}</span>
          </a>
        ))
      ) : (
        <span className="text-micro uppercase tracking-wider text-[var(--text-muted)]">
          No downloadable formats
        </span>
      )}
    </FormatRow>
  );
}
