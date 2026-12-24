import type { ReactNode, Ref } from 'react';
import { Music, Plus, Search } from 'lucide-react';
import type { MusicDiscoveryItem } from '@homelobby/shared';
import {
  ArtCard,
  OverflowMenu,
  StatusChip,
  StatusLed,
  ToolButton,
  ledForMusicItemStatus,
  type LedState,
  type OverflowMenuItem,
} from '../ui';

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
  /** Ref to the card element, for visibility tracking. */
  readonly cardRef?: Ref<HTMLDivElement>;
  /** When set the card shows a menu with "More like {artist}" and "Not for me". */
  readonly onFeedback?: (kind: MusicCardFeedbackKind, genre?: string) => void;
}

export type MusicCardFeedbackKind = 'more_artist' | 'hide_artist' | 'hide_genre';

/** Genre names for display only: first letter of each word upper-cased. The raw name is what gets sent. */
export function capitalizeGenre(genre: string): string {
  return genre.replace(/(^|[\s/-])(\p{L})/gu, (_m, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
}

/** Up to three trimmed, non-empty genres a card can offer to hide. */
export function hideableGenres(item: MusicDiscoveryItem): string[] {
  return (item.genres ?? []).map((g) => g.trim()).filter((g) => g.length > 0).slice(0, 3);
}

/** The artist a card stands for: an artist card is the artist itself, anything else its credited artist. */
export function musicFeedbackName(item: MusicDiscoveryItem): string {
  return (item.itemType === 'artist' ? item.title || item.artist : item.artist).trim();
}

/** Menu rows for a card's feedback menu; empty when the card has no artist to talk about. */
export function musicFeedbackMenuItems(
  item: MusicDiscoveryItem,
  onFeedback: (kind: MusicCardFeedbackKind, genre?: string) => void,
): OverflowMenuItem[] {
  const name = musicFeedbackName(item);
  if (!name) return [];
  return [
    { key: 'more_artist', label: `More like ${name}`, onSelect: () => onFeedback('more_artist') },
    {
      key: 'hide_artist',
      label: 'Not for me',
      title: `Hide ${name} from Discover and mixes`,
      onSelect: () => onFeedback('hide_artist'),
    },
    ...hideableGenres(item).map((genre) => ({
      key: `hide_genre:${genre}`,
      label: `Hide ${capitalizeGenre(genre)}`,
      title: `Hide ${capitalizeGenre(genre)} from Discover and mixes`,
      onSelect: () => onFeedback('hide_genre', genre),
    })),
  ];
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
  cardRef,
  onFeedback,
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
      menu={
        onFeedback ? (
          <OverflowMenu
            label={`More actions for ${item.title}`}
            items={musicFeedbackMenuItems(item, onFeedback)}
          />
        ) : undefined
      }
      cardRef={cardRef}
      onOpen={hasDetailTarget ? openDetail : undefined}
      openLabel={`View ${target.kind} details for ${item.title}`}
      className={className}
    />
  );
}
