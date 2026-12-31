import { useMemo, useState } from 'react';
import { Music } from 'lucide-react';
import type { TrackseerrConcertShow } from '@homelobby/shared';
import { ArtCard, FeedRowFrame, StatusChip } from '../../components/ui';
import { formatConcertDate } from '../../components/views/requests/concertFormat';
import { concertRef } from '../../detail';
import {
  fetchTrackseerrConcertsNearMe,
  fetchTrackseerrSavedConcerts,
} from '../../services/trackseerrApi';
import type { OpenDetailFn } from '../detailOpeners';
import type { DiscoverLoadStep, UnifiedRowEntry } from './types';

export const CONCERTS_ROW_KEY = 'concerts_near';
export const CONCERTS_ROW_TITLE = 'Concerts near you';

export interface ConcertsFeed {
  readonly configured: boolean;
  readonly locationConfigured: boolean;
  readonly nearMe: readonly TrackseerrConcertShow[];
  readonly saved: readonly TrackseerrConcertShow[];
}

const EMPTY_FEED: ConcertsFeed = {
  configured: false,
  locationConfigured: true,
  nearMe: [],
  saved: [],
};

/** Saved shows first, then nearby ones, each show once. */
export function mergeConcertShows(
  nearMe: readonly TrackseerrConcertShow[],
  saved: readonly TrackseerrConcertShow[],
): TrackseerrConcertShow[] {
  const byId = new Map<string, TrackseerrConcertShow>();
  for (const show of saved) {
    byId.set(show.id, { ...show, saved: true });
  }
  for (const show of nearMe) {
    if (!byId.has(show.id)) {
      byId.set(show.id, show);
    }
  }
  return [...byId.values()];
}

function formatCardLine(show: TrackseerrConcertShow): string {
  const date = formatConcertDate(show);
  return show.city ? `${date} • ${show.city}` : date;
}

export function buildConcertRows(
  feed: ConcertsFeed,
  openDetail: OpenDetailFn,
): UnifiedRowEntry[] {
  if (!feed.configured || !feed.locationConfigured) {
    return [];
  }
  const shows = mergeConcertShows(feed.nearMe, feed.saved);
  if (shows.length === 0) {
    return [];
  }
  return [
    {
      key: CONCERTS_ROW_KEY,
      title: CONCERTS_ROW_TITLE,
      render: (isFocused, registerRow) => (
        <FeedRowFrame
          key={CONCERTS_ROW_KEY}
          rowKey={CONCERTS_ROW_KEY}
          title={CONCERTS_ROW_TITLE}
          isFocused={isFocused}
          registerRowRef={registerRow}
          cardDensity="square"
          fullWidth
        >
          {shows.map((show) => (
            <ArtCard
              key={show.id}
              aspect="square"
              imageUrl={show.imageUrl}
              imageAlt={show.name}
              placeholderIcon={<Music className="h-9 w-9 text-amber/50" aria-hidden="true" />}
              title={show.artistName ?? show.name}
              subtitle={formatCardLine(show)}
              tag={show.saved ? <StatusChip tone="success" label="Saved" /> : undefined}
              onOpen={() => openDetail(concertRef(show))}
              openLabel={`View concert ${show.name}`}
            />
          ))}
        </FeedRowFrame>
      ),
    },
  ];
}

type ConcertsLoadResult = Awaited<ReturnType<typeof loadConcertFeed>>;

async function loadConcertFeed() {
  return Promise.allSettled([fetchTrackseerrConcertsNearMe(), fetchTrackseerrSavedConcerts()]);
}

export interface ConcertsDiscoverState {
  readonly load: DiscoverLoadStep<ConcertsLoadResult>;
  readonly feed: ConcertsFeed;
}

export function useConcertsDiscover(): ConcertsDiscoverState {
  const [feed, setFeed] = useState<ConcertsFeed>(EMPTY_FEED);

  const load = useMemo<DiscoverLoadStep<ConcertsLoadResult>>(
    () => ({
      start: loadConcertFeed,
      apply: (res) => {
        if (res.status !== 'fulfilled') return;
        const [near, saved] = res.value;
        for (const part of [near, saved]) {
          if (part.status === 'rejected') {
            console.warn('[discover] concerts load failed', part.reason);
          }
        }
        // A failed half keeps what is already shown.
        setFeed((prev) => ({
          ...prev,
          ...(near.status === 'fulfilled'
            ? {
                configured: near.value.configured,
                locationConfigured: near.value.locationConfigured ?? true,
                nearMe: near.value.items,
              }
            : {}),
          ...(saved.status === 'fulfilled' ? { saved: saved.value.items } : {}),
        }));
      },
    }),
    [],
  );

  return { load, feed };
}
