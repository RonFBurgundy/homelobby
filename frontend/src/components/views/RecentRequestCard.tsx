import { REQUEST_STATUS_LABELS, type RecentRequestItem } from '@homelobby/shared';
import { domainPresentation } from '../../requests';
import { refFromRecentRequest } from '../../detail/recentRequestRefs';
import { ArtCard, StatusChip, StatusLed, ledForRequestStatus } from '../ui';

export interface RecentRequestCardProps {
  readonly req: RecentRequestItem;
  readonly onNavigate: (tab: string) => void;
  /** Called for cards that have a detail view (see `refFromRecentRequest`). */
  readonly onOpen: (req: RecentRequestItem) => void;
}

function domainLabel(item: RecentRequestItem): string {
  if (item.group !== null) {
    // The member count is in the subtitle; keeping the badge short stops it sliding under the LED.
    return item.group.kind === 'playlist' ? 'Playlist' : 'Batch';
  }
  return domainPresentation(item.domain, item.mediaType).label;
}

export function RecentRequestCard({
  req,
  onNavigate,
  onOpen,
}: RecentRequestCardProps): JSX.Element {
  const handleClick = (): void => {
    if (refFromRecentRequest(req) !== null) {
      onOpen(req);
      return;
    }
    if (req.domain === 'books') {
      onNavigate('books');
      return;
    }
    onNavigate('requests');
  };

  const PlaceholderIcon = domainPresentation(req.domain, req.mediaType).icon;
  const subtitle =
    req.group !== null ? `${req.group.availableCount} of ${req.group.count} available` : req.subtitle;

  return (
    <ArtCard
      aspect="poster"
      imageUrl={req.imageUrl}
      imageAlt={req.title}
      placeholderIcon={<PlaceholderIcon className="h-8 w-8 text-amber/60" />}
      title={req.title}
      subtitle={subtitle}
      meta={
        req.requestedBy ? (
          <span className="block truncate font-mono text-amber/90">by {req.requestedBy}</span>
        ) : undefined
      }
      tag={<StatusChip tone="neutral" label={domainLabel(req)} />}
      status={<StatusLed state={ledForRequestStatus(req.status)} label={REQUEST_STATUS_LABELS[req.status]} />}
      onOpen={handleClick}
      openLabel={
        req.group !== null ? `${req.title}, ${req.group.count} requests, ${REQUEST_STATUS_LABELS[req.status]}` : undefined
      }
    />
  );
}
