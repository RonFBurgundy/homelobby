import { BookOpen } from 'lucide-react';
import type { BookItem } from '@homelobby/shared';
import { TitleFormatActions, bookActionTarget } from '../../../actions';
import { FormatRow } from './FormatRow';
import type { LibraryFormatContext } from './registry';

interface EbookSectionProps {
  readonly book: BookItem;
  readonly ctx: LibraryFormatContext;
}

export function EbookFormatSection({ book, ctx }: EbookSectionProps): JSX.Element {
  const target = bookActionTarget(book, {
    ...(ctx.onDownloadClick ? { onDownloadClick: ctx.onDownloadClick } : {}),
    ...(ctx.onOpenAccount ? { onBeforeNavigate: ctx.onOpenAccount } : {}),
  });

  return (
    <FormatRow label="Ebook" icon={BookOpen} saveLabel="Save book">
      <TitleFormatActions target={target} csrfToken={ctx.csrfToken} />
    </FormatRow>
  );
}
