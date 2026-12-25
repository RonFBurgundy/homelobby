import { describe, expect, it, vi } from 'vitest';
import type { MusicProfileAlbum } from '@homelobby/shared';
import { ApiError } from '../../services/api';
import { fetchMusicArtistProfile } from '../../services/trackseerrApi';
import {
  albumRequestBody,
  badgeFor,
  effectiveStatus,
  formatTrackDuration,
  isLiveRequest,
  missingReleases,
  releaseYear,
  requestStateOf,
  trackRequestBody,
} from '../music/artistProfile/profileStatus';

function album(overrides: Partial<MusicProfileAlbum> & { id: string }): MusicProfileAlbum {
  return {
    title: `Album ${overrides.id}`,
    artist: 'Daft Punk',
    coverUrl: null,
    releaseDate: '2001-03-12',
    recordType: 'album',
    status: 'none',
    requestId: null,
    requestStatus: null,
    haveTracks: null,
    totalTracks: null,
    artistDiscoveryId: null,
    ...overrides,
  };
}

const none = new Map<string, string>();

describe('effectiveStatus', () => {
  it('owned, monitored and collecting server statuses win over everything', () => {
    expect(effectiveStatus('in_library', 'a', new Map([['a', 'requested']]), 'r1', 'pending')).toBe('in_library');
    expect(effectiveStatus('monitored', 'a', none, null, null)).toBe('monitored');
    expect(effectiveStatus('collecting', 'a', none, 'r1', 'pending')).toBe('collecting');
  });

  it('a live request makes the item requested, approved ones processing', () => {
    expect(effectiveStatus('partial', 'a', none, 'r1', 'pending')).toBe('requested');
    expect(effectiveStatus('none', 'a', none, 'r1', null)).toBe('requested');
    expect(effectiveStatus('none', 'a', none, 'r1', 'approved')).toBe('processing');
  });

  it('a rejected request leaves the item requestable', () => {
    expect(effectiveStatus('none', 'a', none, 'r1', 'rejected')).toBe('none');
    expect(isLiveRequest('r1', 'Declined')).toBe(false);
    expect(isLiveRequest(null, null)).toBe(false);
  });

  it('falls back to the optimistic status only when the server shows nothing active', () => {
    expect(effectiveStatus('none', 'a', new Map([['a', 'requested']]), null, null)).toBe('requested');
    expect(effectiveStatus('processing', 'a', new Map([['a', 'requested']]), null, null)).toBe('processing');
  });
});

describe('requestStateOf / badgeFor', () => {
  it('maps statuses to request states', () => {
    expect(requestStateOf('available')).toBe('owned');
    expect(requestStateOf('pending')).toBe('requested');
    expect(requestStateOf('processing')).toBe('processing');
    expect(requestStateOf('none')).toBe('requestable');
    expect(requestStateOf('partial')).toBe('requestable');
    expect(requestStateOf('rejected')).toBe('requestable');
  });

  it('maps statuses to StatusChip tones and labels', () => {
    expect(badgeFor('in_library', null, null, null)).toEqual({ tone: 'success', label: 'In Library' });
    expect(badgeFor('partial', null, 3, 14)).toEqual({ tone: 'attention', label: 'Partial 3/14' });
    expect(badgeFor('pending', null, null, null)).toEqual({ tone: 'info', label: 'Pending approval' });
    expect(badgeFor('requested', 'pending', null, null)?.label).toBe('Pending approval');
    expect(badgeFor('requested', 'approved', null, null)?.label).toBe('Requested');
    expect(badgeFor('rejected', null, null, null)?.tone).toBe('error');
    expect(badgeFor('none', null, null, null)).toBeNull();
  });
});

describe('missingReleases', () => {
  it('keeps only releases nobody owns or requested, honouring optimistic requests', () => {
    const releases = [
      album({ id: 'owned', status: 'in_library' }),
      album({ id: 'asked', status: 'none', requestId: 'r1', requestStatus: 'pending' }),
      album({ id: 'rejected', status: 'none', requestId: 'r2', requestStatus: 'rejected' }),
      album({ id: 'partial', status: 'partial' }),
      album({ id: 'fresh', status: 'none' }),
      album({ id: 'justNow', status: 'none' }),
    ];
    const ids = missingReleases(releases, new Map([['justNow', 'requested']])).map((a) => a.id);
    expect(ids).toEqual(['rejected', 'partial', 'fresh']);
  });
});

describe('formatting and request bodies', () => {
  it('formats years and durations', () => {
    expect(releaseYear('2001-03-12')).toBe('2001');
    expect(releaseYear(null)).toBeNull();
    expect(formatTrackDuration(125)).toBe('2:05');
    expect(formatTrackDuration(null)).toBe('');
    expect(formatTrackDuration(0)).toBe('');
  });

  it('builds album and track requests with the catalogue id as foreignId', () => {
    const a = album({ id: 'a1', coverUrl: 'https://img.example/c.jpg' });
    expect(albumRequestBody(a, 'Fallback')).toEqual({
      itemType: 'album',
      title: 'Album a1',
      artist: 'Daft Punk',
      album: 'Album a1',
      coverUrl: 'https://img.example/c.jpg',
      releaseDate: '2001-03-12',
      foreignId: 'a1',
    });
    const body = trackRequestBody(
      { id: 't1', title: 'One More Time', album: 'Discovery', durationSeconds: 320, status: 'none', requestId: null, requestStatus: null },
      'Daft Punk',
      'x'.repeat(501),
    );
    expect(body).toMatchObject({ itemType: 'track', foreignId: 't1', artist: 'Daft Punk', album: 'Discovery', coverUrl: null });
  });
});

describe('fetchMusicArtistProfile', () => {
  const PROFILE = {
    artist: { name: 'Daft Punk', imageUrl: null, imageCredit: null, discoveryId: '27' },
    topTracks: [],
    discography: { albums: [], singlesEps: [], compilations: [], libraryOnly: [] },
  };

  it('requests by discoveryId and parses the profile', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(PROFILE), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );
    const profile = await fetchMusicArtistProfile({ discoveryId: 'a b' }, mockFetch);
    expect(profile.artist.name).toBe('Daft Punk');
    expect(mockFetch.mock.calls[0]?.[0]).toBe('/api/requests/music/artist-profile?discoveryId=a+b');
  });

  it('requests by libraryArtistId', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(PROFILE), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );
    await fetchMusicArtistProfile({ libraryArtistId: 'lib-1' }, mockFetch);
    expect(mockFetch.mock.calls[0]?.[0]).toBe('/api/requests/music/artist-profile?libraryArtistId=lib-1');
  });

  it('rejects a malformed payload and surfaces HTTP errors', async () => {
    const bad = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ artist: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );
    await expect(fetchMusicArtistProfile({ discoveryId: '1' }, bad)).rejects.toThrow();
    const notFound = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Artist profile not found' }), { status: 404, headers: { 'Content-Type': 'application/json' } }),
    );
    await expect(fetchMusicArtistProfile({ discoveryId: '1' }, notFound)).rejects.toBeInstanceOf(ApiError);
  });
});
