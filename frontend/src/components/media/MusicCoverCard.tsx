import type { ReactNode } from 'react';
import { Music, Plus, Search } from 'lucide-react';
import type { MusicDiscoveryItem } from '@homelobby/shared';
import { ArtCard, StatusChip, StatusLed, ToolButton, ledForMusicItemStatus, type LedState } from '../ui';

export interface MusicCoverCardProps {
  readonly item: MusicDiscoveryItem;
  readonly onOpenDetail: (kind: 'album' | 'artist', id: string) => void;
  readonly onOpenArtist?: (artistId: string) => void;
  readonly onRequest?: (item: MusicDiscoveryItem) => Promise<void>;
  readonly requestingId?: string | null;
  readonly showRequestAction?: boolean;
  /** True when a connected music library already holds this item; only shown when the request status says nothing more specific. */
  readonly inLibrary?: boolean;
  readonly className?: string;
}

export function resolveMusicDetailTarget(item: MusicDiscoveryItem): {
  readonly kind: 'album' | 'artist';
  readonly id: string;
} {
  if (item.itemType === 'artist') {
    return { kind: 'artist', id: item.artistDiscoveryId ?? item.id };
  }
  if (item.albumDiscoveryId) {
    return { kind: 'album', id: item.albumDiscoveryId };
  }
  if (item.artistDiscoveryId && item.itemType === 'track') {
    return { kind: 'artist', id: item.artistDiscoveryId };
  }
  return { kind: 'album', id: item.id };
}

const MUSIC_STATUS_LABELS: Readonly<Record<string, string>> = {
  available: 'In Library',
  in_library: 'In Library',
  requested: 'Requested',
  pending: 'Requested',
  approved: 'Requested',
  processing: 'Processing',
  monitored: 'Processing',
  collecting: 'Processing',
  partial: 'Partially available',
};

function musicItemState(item: MusicDiscoveryItem, inLibrary: boolean): {
  readonly label: string;
  readonly led: LedState | null;
  readonly requestable: boolean;
} {
  const status = (item.status ?? item.requestStatus ?? '').toLowerCase();
  const led = ledForMusicItemStatus(status);
  if (led === null) {
    if (inLibrary) return { label: 'In Library', led: 'available', requestable: false };
    return { label: '', led: null, requestable: item.itemType !== 'artist' };
  }
  return {
    label: MUSIC_STATUS_LABELS[status] ?? '',
    led,
    requestable: status === 'partial',
  };
}

/**
 * Shared TrackSeerr album/artist/track cover card (1:1 cover, type/status badges, title, artist, optional request button).
 */
export function MusicCoverCard({
  item,
  onOpenDetail,
  onOpenArtist,
  onRequest,
  requestingId = null,
  showRequestAction = true,
  inLibrary = false,
  className = '',
}: MusicCoverCardProps): JSX.Element {
  const chip = musicItemState(item, inLibrary);
  const busy = requestingId === item.id;
  const target = resolveMusicDetailTarget(item);
  const hasDetailTarget =
    Boolean(item.albumDiscoveryId || item.artistDiscoveryId) ||
    item.itemType === 'album' ||
    item.itemType === 'artist';
  const openDetail = (): void => onOpenDetail(target.kind, target.id);
  const artistLabel = item.artist || 'Unknown Artist';
  const artistDiscoveryId =
    item.itemType !== 'artist' && item.artistDiscoveryId ? item.artistDiscoveryId : null;
  const subtitle: ReactNode = artistDiscoveryId ? (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onOpenArtist?.(artistDiscoveryId);
      }}
      aria-label={`View artist ${artistLabel}`}
      className="relative z-20 max-w-full truncate text-left text-micro text-[var(--text-secondary)] underline decoration-transparent underline-offset-2 transition-colors hover:text-amber hover:decoration-amber focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber"
    >
      {artistLabel}
    </button>
  ) : (
    artistLabel
  );

  let tools: JSX.Element | undefined;
  if (showRequestAction && onRequest) {
    if (chip.requestable) {
      tools = (
        <ToolButton
          icon={<Plus />}
          label="Request"
          variant="accent"
          busy={busy}
          busyLabel="Requesting..."
          onClick={() => {
            void onRequest(item);
          }}
        />
      );
    } else if (!chip.label) {
      tools = <ToolButton icon={<Search />} label="Inspect" onClick={openDetail} />;
    }
  }

  return (
    <ArtCard
      aspect="square"
      imageUrl={item.coverUrl}
      imageAlt={`Cover for ${item.title}`}
      placeholderIcon={<Music className="h-9 w-9 text-amber/50" aria-hidden="true" />}
      title={item.title}
      subtitle={subtitle}
      tag={<StatusChip tone="neutral" label={item.itemType} />}
      status={
        chip.led !== null && chip.label ? (
          <StatusLed state={chip.led} label={chip.label} />
        ) : undefined
      }
      tools={tools}
      onOpen={hasDetailTarget ? openDetail : undefined}
      openLabel={`View ${target.kind} details for ${item.title}`}
      className={className}
    />
  );
}
