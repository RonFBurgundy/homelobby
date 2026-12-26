import type { AudiobookItem } from '@homelobby/shared';
import { TitleFormatActions, audiobookActionTarget } from '../../../actions';
import { AudiobookIcon } from '../AudiobookIcon';
import { formatAudiobookDuration } from '../AudiobookCoverCard';
import { FormatRow } from './FormatRow';
import type { LibraryFormatContext } from './registry';

interface AudiobookSectionProps {
  readonly item: AudiobookItem;
  readonly ctx: LibraryFormatContext;
}

export function AudiobookFormatSection({ item, ctx }: AudiobookSectionProps): JSX.Element {
  const target = audiobookActionTarget(item, {
    ...(ctx.onDownloadClick ? { onDownloadClick: ctx.onDownloadClick } : {}),
  });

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
    >
      <TitleFormatActions target={target} csrfToken={ctx.csrfToken} />
    </FormatRow>
  );
}
