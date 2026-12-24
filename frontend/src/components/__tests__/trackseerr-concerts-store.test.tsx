import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TrackseerrConcertShow, TrackseerrStoreLink } from '@homelobby/shared';
import { formatConcertDate, formatLocation } from '../views/requests/concertFormat';
import {
  ArtistShowsList,
  StoreLinksRow,
  releaseGroupMbidFromAlbumId,
  storeLinkLabel,
} from '../views/requests/MusicShowsAndStores';
import {
  fetchArtistConcerts,
  fetchStoreLinks,
  showCalendarUrl,
} from '../../services/trackseerrApi';

const show: TrackseerrConcertShow = {
  id: 'evt:1',
  name: 'Beck Live',
  artistName: 'Beck',
  localDate: null,
  startsAt: null,
  venueName: 'The Venue',
  city: 'Austin',
  region: null,
  countryCode: 'US',
  distanceKm: 12.34,
  ticketUrl: null,
  imageUrl: null,
  saved: false,
};

describe('concert format helpers', () => {
  it('formats date and location with fallbacks', () => {
    expect(formatConcertDate(show)).toBe('Date TBA');
    expect(formatConcertDate({ ...show, localDate: 'not-a-date' })).toBe('not-a-date');
    expect(formatConcertDate({ ...show, localDate: '2027-03-05T12:00:00' })).toContain('2027');
    expect(formatLocation(show)).toBe('The Venue • Austin • US');
    expect(formatLocation({ ...show, venueName: null, city: null, countryCode: null })).toBe('Venue TBA');
  });
});

describe('shows and buy links rendering', () => {
  it('renders shows with distance and calendar href', () => {
    const html = renderToStaticMarkup(<ArtistShowsList shows={[show]} />);
    expect(html).toContain('href="/api/requests/music/concerts/evt%3A1/calendar.ics"');
    expect(html).toContain('download');
    expect(html).toContain('Add to calendar');
    expect(html).toContain('12.3 km');
  });

  it('renders the empty state', () => {
    expect(renderToStaticMarkup(<ArtistShowsList shows={[]} />)).toContain('No upcoming shows found.');
  });

  it('renders buy links with safe rel/target and search labels', () => {
    const links: TrackseerrStoreLink[] = [
      { store: 'Bandcamp', label: 'Buy on Bandcamp', url: 'https://bandcamp.com/x', kind: 'direct', listen: false },
      { store: 'Amazon', label: 'Amazon', url: 'https://amazon.com/s', kind: 'search', listen: false },
    ];
    const html = renderToStaticMarkup(<StoreLinksRow links={links} />);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('Buy on Bandcamp');
    expect(html).toContain('Search Amazon');
    expect(storeLinkLabel(links[1] as TrackseerrStoreLink)).toBe('Search Amazon');
    expect(renderToStaticMarkup(<StoreLinksRow links={[]} />)).toBe('');
  });

  it('labels the section Listen & buy and marks only listen links with a headphones icon, in API order', () => {
    const links: TrackseerrStoreLink[] = [
      { store: 'YouTube Music', label: 'YouTube Music', url: 'https://music.youtube.com/s', kind: 'direct', listen: true },
      { store: 'Bandcamp', label: 'Buy on Bandcamp', url: 'https://bandcamp.com/x', kind: 'direct', listen: false },
    ];
    const html = renderToStaticMarkup(<StoreLinksRow links={links} />);
    expect(html).toContain('aria-label="Listen &amp; buy"');
    expect(html).not.toContain('Where to buy');
    expect(html.indexOf('YouTube Music')).toBeLessThan(html.indexOf('Buy on Bandcamp'));
    expect(html.match(/lucide-headphones/g)).toHaveLength(1);
    expect(html).toContain('title="Has previews"');
  });

  it('extracts the release-group id only from musicbrainz release-group album ids', () => {
    const id = '0d3e7c1a-1b2c-4d5e-8f90-a1b2c3d4e5f6';
    expect(releaseGroupMbidFromAlbumId(`musicbrainz:release-group:${id.toUpperCase()}`)).toBe(id);
    expect(releaseGroupMbidFromAlbumId('musicbrainz:artist:' + id)).toBeUndefined();
    expect(releaseGroupMbidFromAlbumId('deezer:123')).toBeUndefined();
    expect(releaseGroupMbidFromAlbumId(null)).toBeUndefined();
  });

  it('keeps the audio preview player out of the music components', () => {
    expect(renderToStaticMarkup(<StoreLinksRow links={[]} />)).not.toContain('<audio');
  });
});

describe('api helpers', () => {
  it('builds the expected URLs', async () => {
    expect(showCalendarUrl('a/b')).toBe('/api/requests/music/concerts/a%2Fb/calendar.ics');
    const f = vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Response(JSON.stringify({ configured: true, items: [], links: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    await fetchArtistConcerts('Beck & Co', f);
    expect(f.mock.calls[0]?.[0]).toBe('/api/requests/music/concerts/artist?name=Beck%20%26%20Co');
    await fetchStoreLinks('Beck', 'Odelay', f);
    expect(f.mock.calls[1]?.[0]).toBe('/api/requests/music/store-links?artist=Beck&album=Odelay');
    await fetchStoreLinks('Beck', undefined, f);
    expect(f.mock.calls[2]?.[0]).toBe('/api/requests/music/store-links?artist=Beck');
    const mbid = '0d3e7c1a-1b2c-4d5e-8f90-a1b2c3d4e5f6';
    await fetchStoreLinks('Beck', 'Odelay', f, { releaseGroupMbid: mbid });
    expect(f.mock.calls[3]?.[0]).toBe(`/api/requests/music/store-links?artist=Beck&album=Odelay&releaseGroupMbid=${mbid}`);
  });
});
