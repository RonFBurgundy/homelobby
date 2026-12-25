import { Download } from 'lucide-react';
import type { AudiobookItem } from '@homelobby/shared';
import { safeHref } from '../../../lib';
import { deleteSavedItem, fetchSavedItems, saveItem } from '../../../services';
import { AudiobookIcon } from '../AudiobookIcon';
import { formatAudiobookDuration } from '../AudiobookCoverCard';
import { FormatRow } from './FormatRow';
import type { LibraryFormatContext, LibrarySaveControl } from './registry';
import { useSelfManagedSave } from './useSelfManagedSave';

interface AudiobookSectionProps {
  readonly item: AudiobookItem;
  readonly ctx: LibraryFormatContext;
}

function useAudiobookSave(item: AudiobookItem, ctx: LibraryFormatContext): LibrarySaveControl | null {
  const own = useSelfManagedSave({
    csrfToken: ctx.save ? null : ctx.csrfToken,
    entryKey: ctx.save ? 'host' : `audiobook:${item.id}`,
    errorLabel: 'saved audiobook',
    load: async () => {
      if (ctx.save) {
        return false;
      }
      const saved = await fetchSavedItems();
      return saved.some((entry) => entry.kind === 'audiobook' && entry.itemId === item.id);
    },
    toggle: async (currentlySaved, csrfToken) => {
      if (currentlySaved) {
        await deleteSavedItem('audiobook', item.id, csrfToken);
        return;
      }
      await saveItem(
        {
          kind: 'audiobook',
          itemId: item.id,
          title: item.title,
          authors: item.authors,
          coverUrl: item.coverUrl || null,
        },
        csrfToken,
      );
    },
  });
  return ctx.save ?? own;
}

export function AudiobookFormatSection({ item, ctx }: AudiobookSectionProps): JSX.Element {
  const save = useAudiobookSave(item, ctx);
  const duration = formatAudiobookDuration(item.durationSeconds);
  const chapters =
    item.numChapters !== null && item.numChapters > 0
      ? `${item.numChapters} ${item.numChapters === 1 ? 'chapter' : 'chapters'}`
      : null;
  const meta = [duration, chapters].filter((part): part is string => Boolean(part)).join(' · ');

  return (
    <FormatRow
      label="Audiobook"
      icon={AudiobookIcon}
      meta={meta || undefined}
      saveLabel="Save"
      save={save}
    >
      {(() => {
        const downloadHref = safeHref(item.downloadUrl);
        return downloadHref ? (
          <a
            href={downloadHref}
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
      })()}
    </FormatRow>
  );
}
