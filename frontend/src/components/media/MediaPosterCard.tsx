import { Film, Plus, Star, Tv } from 'lucide-react';
import type { MediaAvailabilityStatus, SeerrMediaItem } from '@homelobby/shared';
import { ArtCard, StatusChip, StatusLed, ToolButton, ledForMediaAvailability } from '../ui';

export interface MediaPosterCardProps {
  readonly item: SeerrMediaItem;
  readonly onOpen: (item: SeerrMediaItem) => void;
  readonly onQuickRequest?: (item: SeerrMediaItem) => void;
  readonly quickRequestDisabled?: boolean;
  readonly priority?: boolean;
  readonly className?: string;
}

function availabilityLabel(status: MediaAvailabilityStatus): string {
  switch (status) {
    case 'available':
      return 'Available';
    case 'partially_available':
      return 'Partially available';
    case 'processing':
      return 'Processing';
    case 'pending':
      return 'Requested';
    case 'unknown':
      return '';
  }
}

function isRequestable(status: MediaAvailabilityStatus): boolean {
  return status === 'partially_available' || status === 'unknown';
}

function releaseYear(dateStr: string | null): string | null {
  if (!dateStr) {
    return null;
  }
  const match = /^(\d{4})/.exec(dateStr);
  return match?.[1] ?? null;
}

/**
 * Shared Seerr movie/TV poster card (2:3 poster, type tag, availability status, title, year, rating).
 */
export function MediaPosterCard({
  item,
  onOpen,
  onQuickRequest,
  quickRequestDisabled = false,
  priority = false,
  className = '',
}: MediaPosterCardProps): JSX.Element {
  const year = releaseYear(item.releaseDate);
  const led = ledForMediaAvailability(item.status);
  const showQuickRequest =
    onQuickRequest !== undefined && item.mediaType === 'movie' && isRequestable(item.status);

  return (
    <ArtCard
      aspect="poster"
      imageUrl={item.posterUrl}
      imageAlt={item.title}
      priority={priority}
      placeholderIcon={
        item.mediaType === 'tv' ? (
          <Tv className="h-8 w-8" aria-hidden="true" />
        ) : (
          <Film className="h-8 w-8" aria-hidden="true" />
        )
      }
      title={item.title}
      tag={<StatusChip tone="neutral" label={item.mediaType === 'tv' ? 'TV' : 'Movie'} />}
      status={
        led !== null ? <StatusLed state={led} label={availabilityLabel(item.status)} /> : undefined
      }
      meta={
        <div className="flex items-center justify-between gap-2">
          <span>{year ?? 'TBA'}</span>
          {item.voteAverage !== null && item.voteAverage > 0 && (
            <span className="inline-flex items-center gap-1 text-amber">
              <Star className="h-3 w-3 fill-amber text-amber" aria-hidden="true" />
              <span>{item.voteAverage.toFixed(1)}</span>
            </span>
          )}
        </div>
      }
      tools={
        showQuickRequest ? (
          <ToolButton
            icon={<Plus />}
            label="Request"
            variant="accent"
            disabled={quickRequestDisabled}
            onClick={() => onQuickRequest(item)}
          />
        ) : undefined
      }
      onOpen={() => onOpen(item)}
      className={className}
    />
  );
}
