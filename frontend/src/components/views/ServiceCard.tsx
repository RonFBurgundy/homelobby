import {
  BookOpen,
  Eye,
  EyeOff,
  ExternalLink,
  Film,
  Globe,
  Music,
  Radio,
  Search,
  Server,
  Sparkles,
  Tv,
} from 'lucide-react';
import type {
  ServiceCategory,
  ServiceIcon,
  ServiceItem,
  ServiceStatusEntry,
} from '@homelobby/shared';
import { filterAppLinksForPlatform, type ViewerPlatform } from '../../services/appLinkPlatform';
import { AudiobookIcon } from '../media';
import { ToolButton } from '../ui';
import { StatusChip } from '../ui/StatusChip';

export const CATEGORY_LABELS: Record<ServiceCategory, string> = {
  media: 'Media',
  music: 'Music',
  requests: 'Requests',
  books: 'Books',
  audiobooks: 'Audiobooks',
  utilities: 'Utilities',
  other: 'Other',
};

export const LAN_ONLY_HINT = 'Only admins see this link. Users see the card and its health.';

function renderServiceIcon(icon: ServiceIcon): JSX.Element {
  const iconClass = 'h-5 w-5 text-amber';
  switch (icon) {
    case 'tv':
      return <Tv className={iconClass} aria-hidden="true" />;
    case 'music':
      return <Music className={iconClass} aria-hidden="true" />;
    case 'film':
      return <Film className={iconClass} aria-hidden="true" />;
    case 'book':
      return <BookOpen className={iconClass} aria-hidden="true" />;
    case 'headphones':
      return <AudiobookIcon className={iconClass} aria-hidden="true" />;
    case 'search':
      return <Search className={iconClass} aria-hidden="true" />;
    case 'server':
      return <Server className={iconClass} aria-hidden="true" />;
    case 'globe':
      return <Globe className={iconClass} aria-hidden="true" />;
    case 'radio':
      return <Radio className={iconClass} aria-hidden="true" />;
    case 'sparkles':
      return <Sparkles className={iconClass} aria-hidden="true" />;
  }
}

function getServiceLedMeta(entry: ServiceStatusEntry | undefined): {
  readonly title: string;
  readonly ledClass: string;
} {
  if (!entry || entry.state === 'unknown') {
    return {
      title: 'Unmonitored',
      ledClass: 'bg-[var(--text-muted)]',
    };
  }
  switch (entry.state) {
    case 'online':
      return {
        title: entry.latencyMs !== null ? `Online · ${entry.latencyMs} ms` : 'Online',
        ledClass: 'bg-status-success shadow-led-success',
      };
    case 'degraded':
      return {
        title: entry.latencyMs !== null ? `Degraded · ${entry.latencyMs} ms` : 'Degraded',
        ledClass: 'bg-amber shadow-led-amber',
      };
    case 'offline':
      return {
        title: 'Offline',
        ledClass: 'bg-status-error shadow-led-error',
      };
  }
}

export interface ServiceCardProps {
  readonly service: ServiceItem;
  readonly isAdmin: boolean;
  readonly isHidden: boolean;
  readonly statusEntry: ServiceStatusEntry | undefined;
  /** False when status monitoring is off: the card then shows no LED at all. */
  readonly showStatus: boolean;
  readonly viewerPlatform: ViewerPlatform;
  readonly onHide: (slug: string) => void;
  readonly onUnhide: (slug: string) => void;
}

export function ServiceCard({
  service,
  isAdmin,
  isHidden,
  statusEntry,
  showStatus,
  viewerPlatform,
  onHide,
  onUnhide,
}: ServiceCardProps): JSX.Element {
  // Without status monitoring there is nothing to say about a card, so no LED at all.
  const ledMeta = showStatus ? getServiceLedMeta(statusEntry) : null;
  return (
    <article
          className="flex flex-col justify-between gap-3 rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-card)] p-4 transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--bg-card-hover)]"
    >
      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] border border-[var(--border-default)] bg-[var(--bg-surface-elevated)]">
              {renderServiceIcon(service.icon)}
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                {service.name}
              </h2>
              <div className="mt-0.5 flex flex-wrap gap-1">
                {service.categories.map((cat) => (
                  <span
                    key={cat}
                    className="inline-block rounded-[3px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-micro uppercase tracking-wider text-[var(--text-secondary)]"
                  >
                    {CATEGORY_LABELS[cat]}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {ledMeta && (
            <span
              title={ledMeta.title}
              aria-label={ledMeta.title}
              className={`mt-1 inline-block h-2.5 w-2.5 shrink-0 rounded-full ${ledMeta.ledClass}`}
            />
          )}
        </div>

        {service.description && (
          <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
            {service.description}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] pt-3">
        {isHidden ? (
          <ToolButton
            icon={<Eye />}
            label="Unhide"
            ariaLabel={`Unhide ${service.name}`}
            onClick={() => onUnhide(service.slug)}
          />
        ) : (
          <ToolButton
            icon={<EyeOff />}
            label="Hide"
            ariaLabel={`Hide ${service.name}`}
            onClick={() => onHide(service.slug)}
          />
        )}
        {filterAppLinksForPlatform(service.appLinks, viewerPlatform).map(
          (appLink, index) => (
            <a
              key={`app-${appLink.url}-${index}`}
              href={appLink.url}
              rel="noopener noreferrer"
              data-app-link-platform={appLink.platform}
              className="tape-deck-btn h-9 px-2.5 text-xs text-[var(--text-secondary)]"
            >
              <span>{appLink.label}</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          ),
        )}
        {service.extraLinks.map((extra, index) => (
          <a
            key={`${extra.url}-${index}`}
            href={extra.url}
            target="_blank"
            rel="noopener noreferrer"
            className="tape-deck-btn h-9 px-2.5 text-xs text-[var(--text-secondary)]"
          >
            <span>{extra.label}</span>
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        ))}
        {service.launchUrl !== null ? (
          <>
            {isAdmin && !service.launchLinkUsersCanSee ? (
              <StatusChip
                tone="neutral"
                label="LAN only"
                title={LAN_ONLY_HINT}
                ariaLabel={LAN_ONLY_HINT}
              />
            ) : null}
            <a
              href={service.launchUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="tape-deck-btn h-9 px-3 text-xs text-amber"
            >
              <span>{service.actionLabel}</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </>
        ) : null}
      </div>
    </article>
  );
}
