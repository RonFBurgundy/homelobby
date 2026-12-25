import { useState } from 'react';
import { Bookmark } from 'lucide-react';
import type { AudiobookItem } from '@homelobby/shared';
import { ArtCard, StatusChip, ToolButton } from '../ui';
import { AudiobookIcon } from './AudiobookIcon';

export function formatAudiobookDuration(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) {
    return null;
  }
  const totalMinutes = Math.round(seconds / 60);
  if (totalMinutes < 1) {
    return '< 1m';
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) {
    return `${minutes}m`;
  }
  if (minutes === 0) {
    return `${hours}h`;
  }
  return `${hours}h ${minutes}m`;
}

export interface AudiobookCoverProps {
  readonly coverUrl: string;
  readonly title: string;
  readonly className?: string;
}

export function AudiobookCover({
  coverUrl,
  title,
  className = '',
}: AudiobookCoverProps): JSX.Element {
  const [failed, setFailed] = useState<boolean>(false);

  if (!coverUrl || failed) {
    return (
      <div
        className={`flex h-full w-full items-center justify-center bg-elevated text-ink-muted ${className}`}
      >
        <AudiobookIcon className="h-10 w-10 text-amber/60" aria-hidden="true" />
      </div>
    );
  }

  return (
    <img
      src={coverUrl}
      alt={`Cover for ${title}`}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={`h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03] ${className}`}
    />
  );
}

export interface AudiobookCoverCardProps {
  readonly item: AudiobookItem;
  readonly onOpen: (item: AudiobookItem) => void;
  readonly saved?: boolean;
  readonly onToggleSaved?: (item: AudiobookItem) => void;
  readonly saveDisabled?: boolean;
  readonly priority?: boolean;
  readonly className?: string;
}

/**
 * Shared Audiobookshelf audiobook cover card (1:1 cover, AUDIOBOOK + duration badges, title, authors, narrators).
 */
export function AudiobookCoverCard({
  item,
  onOpen,
  saved = false,
  onToggleSaved,
  saveDisabled = false,
  priority = false,
  className = '',
}: AudiobookCoverCardProps): JSX.Element {
  const durationLabel = formatAudiobookDuration(item.durationSeconds);

  return (
    <ArtCard
      aspect="square"
      imageUrl={item.coverUrl || null}
      imageAlt={`Cover for ${item.title}`}
      placeholderIcon={<AudiobookIcon className="h-10 w-10 text-amber/60" aria-hidden="true" />}
      title={item.title}
      subtitle={item.authors.join(', ') || 'Unknown author'}
      priority={priority}
      tag={<StatusChip tone="neutral" label="AUDIOBOOK" />}
      meta={
        <>
          {item.narrators.length > 0 && (
            <p className="truncate">Narrated by {item.narrators.join(', ')}</p>
          )}
          {durationLabel && <p className="font-mono text-amber">{durationLabel}</p>}
        </>
      }
      onOpen={() => onOpen(item)}
      tools={
        onToggleSaved ? (
          <ToolButton
            icon={<Bookmark className={saved ? 'fill-current text-amber' : undefined} />}
            label={saved ? 'Saved' : 'Save'}
            ariaLabel={saved ? 'Remove from saved' : 'Save audiobook'}
            ariaPressed={saved}
            variant={saved ? 'accent' : 'default'}
            disabled={saveDisabled}
            onClick={() => onToggleSaved(item)}
          />
        ) : undefined
      }
      className={className}
    />
  );
}
