import { useEffect, useState } from 'react';
import { CalendarPlus, ExternalLink, Headphones, MapPin } from 'lucide-react';
import type { TrackseerrConcertShow, TrackseerrStoreLink } from '@homelobby/shared';
import { safeHref } from '../../../lib';
import { fetchArtistConcerts, fetchStoreLinks, showCalendarUrl } from '../../../services/trackseerrApi';
import { formatConcertDate, formatLocation } from './concertFormat';

export function storeLinkLabel(link: TrackseerrStoreLink): string {
  const name = link.label.trim().length > 0 ? link.label : link.store;
  return link.kind === 'search' ? `Search ${link.store.trim().length > 0 ? link.store : name}` : name;
}

const RELEASE_GROUP_ID = /^musicbrainz:release-group:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** The MusicBrainz release-group UUID inside an album discovery id, or undefined for any other id. */
export function releaseGroupMbidFromAlbumId(albumId: string | null | undefined): string | undefined {
  const match = albumId ? RELEASE_GROUP_ID.exec(albumId.trim()) : null;
  return match?.[1]?.toLowerCase();
}

export interface ArtistShowsListProps {
  readonly shows: readonly TrackseerrConcertShow[];
}

export function ArtistShowsList({ shows }: ArtistShowsListProps): JSX.Element {
  if (shows.length === 0) {
    return (
      <div className="rounded-card border border-line bg-card p-4 text-center text-xs text-ink-secondary">
        No upcoming shows found.
      </div>
    );
  }
  return (
    <ul className="space-y-2">
      {shows.map((show) => (
        <li
          key={show.id}
          className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-card p-2.5"
        >
          <div className="min-w-0 space-y-0.5">
            <p className="text-xs font-semibold text-ink">{formatConcertDate(show)}</p>
            <p className="flex items-center gap-1 text-micro text-ink-muted">
              <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{formatLocation(show)}</span>
              {show.distanceKm !== null && (
                <span className="ml-1 font-mono text-ink/85">{show.distanceKm.toFixed(1)} km</span>
              )}
            </p>
          </div>
          <a
            href={showCalendarUrl(show.id)}
            download
            className="tape-deck-btn h-7 px-2.5 text-micro text-amber"
          >
            <CalendarPlus className="h-3 w-3" aria-hidden="true" />
            <span>Add to calendar</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

export interface StoreLinksRowProps {
  readonly links: readonly TrackseerrStoreLink[];
}

export function StoreLinksRow({ links }: StoreLinksRowProps): JSX.Element | null {
  if (links.length === 0) {
    return null;
  }
  return (
    <section aria-label="Listen & buy" className="space-y-2">
      <h4 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
        Listen &amp; buy
      </h4>
      <div className="flex flex-wrap gap-2">
        {links.map((link) => {
          const href = safeHref(link.url);
          return href ? (
            <a
              key={`${link.store}:${link.url}`}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              title={link.listen ? 'Has previews' : undefined}
              className="tape-deck-btn min-h-[44px] px-3 text-micro text-amber sm:h-7 sm:min-h-0 sm:px-2.5"
            >
              {link.listen ? <Headphones className="h-3 w-3" aria-hidden="true" /> : null}
              <span>{storeLinkLabel(link)}</span>
              {link.listen ? null : <ExternalLink className="h-3 w-3" aria-hidden="true" />}
            </a>
          ) : (
            <span
              key={`${link.store}:${link.url}`}
              aria-disabled="true"
              className="tape-deck-btn min-h-[44px] cursor-not-allowed px-3 text-micro text-ink-muted opacity-50 sm:h-7 sm:min-h-0 sm:px-2.5"
            >
              <span>{storeLinkLabel(link)}</span>
            </span>
          );
        })}
      </div>
    </section>
  );
}

export interface ArtistShowsSectionProps {
  readonly artistName: string;
}

/** Lazy-loads upcoming shows for an artist when mounted. */
export function ArtistShowsSection({ artistName }: ArtistShowsSectionProps): JSX.Element {
  const [shows, setShows] = useState<readonly TrackseerrConcertShow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setShows(null);
    setError(null);
    fetchArtistConcerts(artistName)
      .then((res) => {
        if (!cancelled) {
          setShows(res.items);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load shows');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [artistName]);

  return (
    <section aria-label="Upcoming shows" className="space-y-2">
      <h4 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
        Upcoming shows
      </h4>
      {error ? (
        <div role="alert" className="text-xs text-status-error">
          {error}
        </div>
      ) : shows === null ? (
        <div className="text-xs text-ink-secondary">Loading shows…</div>
      ) : (
        <ArtistShowsList shows={shows} />
      )}
    </section>
  );
}

export interface StoreLinksSectionProps {
  readonly artist: string;
  readonly album?: string;
  /** MusicBrainz release-group id of the album, when known; lets the server find exact links. */
  readonly releaseGroupMbid?: string;
}

/** Lazy-loads buy links; renders nothing on failure or when there are none. */
export function StoreLinksSection({ artist, album, releaseGroupMbid }: StoreLinksSectionProps): JSX.Element | null {
  const [links, setLinks] = useState<readonly TrackseerrStoreLink[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLinks([]);
    fetchStoreLinks(
      artist,
      album,
      fetch,
      releaseGroupMbid !== undefined ? { releaseGroupMbid } : {},
    )
      .then((res) => {
        if (!cancelled) {
          setLinks(res.links);
        }
      })
      .catch((err: unknown) => {
        // Buy links are optional; log the root cause and render nothing.
        console.warn('Failed to load store links', err instanceof Error ? err.message : err);
      });
    return () => {
      cancelled = true;
    };
  }, [artist, album, releaseGroupMbid]);

  return <StoreLinksRow links={links} />;
}
