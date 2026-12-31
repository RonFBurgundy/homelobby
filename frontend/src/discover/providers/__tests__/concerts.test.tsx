import { describe, expect, it, vi } from 'vitest';
import type { TrackseerrConcertShow } from '@homelobby/shared';
import { buildConcertRows, mergeConcertShows, type ConcertsFeed } from '../concerts';

function show(id: string, saved = false): TrackseerrConcertShow {
  return {
    id,
    name: `Show ${id}`,
    artistName: null,
    localDate: '2027-03-01',
    startsAt: null,
    venueName: null,
    city: null,
    region: null,
    countryCode: null,
    distanceKm: null,
    ticketUrl: null,
    imageUrl: null,
    saved,
  };
}

const FEED: ConcertsFeed = {
  configured: true,
  locationConfigured: true,
  nearMe: [show('a'), show('b')],
  saved: [show('b', true)],
};

describe('concerts feed row', () => {
  it('puts saved shows first and lists each show once', () => {
    const merged = mergeConcertShows(FEED.nearMe, FEED.saved);
    expect(merged.map((s) => [s.id, s.saved])).toEqual([
      ['b', true],
      ['a', false],
    ]);
    expect(buildConcertRows(FEED, vi.fn()).map((r) => r.title)).toEqual(['Concerts near you']);
  });

  it('has no row when unconfigured, without a location, or empty', () => {
    expect(buildConcertRows({ ...FEED, configured: false }, vi.fn())).toEqual([]);
    expect(buildConcertRows({ ...FEED, locationConfigured: false }, vi.fn())).toEqual([]);
    expect(buildConcertRows({ ...FEED, nearMe: [], saved: [] }, vi.fn())).toEqual([]);
  });
});
