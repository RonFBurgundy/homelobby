import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MusicDiscoveryItem, MusicDiscoveryRow, MusicForMeSetup } from '@homelobby/shared';
import {
  clearMusicOnboardingCache,
  patchMusicRowsRequested,
  prefetchMusicOnboarding,
  readCachedMusicOnboardingDone,
} from '../music';
import {
  bannerArtUrls,
  feedbackArtistName,
  feedbackEvent,
  feedbackToastMessage,
  isHiddenByFeedback,
  musicSetupBanner,
  nextHiddenSet,
  withoutHiddenArtists,
} from '../musicTaste';

function item(over: Partial<MusicDiscoveryItem>): MusicDiscoveryItem {
  return {
    id: 'i',
    itemType: 'album',
    title: 'Odelay',
    artist: 'Beck',
    album: null,
    coverUrl: null,
    releaseDate: null,
    status: null,
    requestStatus: null,
    ...over,
  };
}

const artistCard = item({ id: 'a', itemType: 'artist', title: 'Beck', artist: '', coverUrl: 'https://i/a.jpg' });
const albumCard = item({ id: 'b', coverUrl: 'https://i/b.jpg' });
const otherCard = item({ id: 'c', title: 'Kid A', artist: 'Radiohead', coverUrl: 'https://i/c.jpg' });
const rows: MusicDiscoveryRow[] = [
  { key: 'gems', title: 'Hidden gems', kind: 'gems', items: [artistCard, albumCard, otherCard] },
  { key: 'x', title: 'X', kind: 'x', items: [albumCard] },
];

describe('feedback artist and optimistic removal', () => {
  it('names an artist card by its title and any other card by its credited artist', () => {
    expect(feedbackArtistName(artistCard)).toBe('Beck');
    expect(feedbackArtistName(albumCard)).toBe('Beck');
  });

  it('drops every card of a hidden artist from all rows, case-insensitively', () => {
    const hidden = nextHiddenSet(new Set(), 'BECK', true);
    const out = withoutHiddenArtists(rows, hidden);
    expect(out[0]?.items.map((i) => i.id)).toEqual(['c']);
    expect(out[1]?.items).toEqual([]);
    expect(isHiddenByFeedback(otherCard, hidden)).toBe(false);
  });

  it('returns the same rows when nothing is hidden, and untouched rows keep identity', () => {
    expect(withoutHiddenArtists(rows, new Set())).toBe(rows);
    const out = withoutHiddenArtists(rows, new Set(['nobody']));
    expect(out[0]).toBe(rows[0]);
  });

  it('nextHiddenSet adds, removes and is a no-op when already in the wanted state', () => {
    const empty: ReadonlySet<string> = new Set();
    const one = nextHiddenSet(empty, ' Beck ', true);
    expect([...one]).toEqual(['beck']);
    expect(nextHiddenSet(one, 'beck', true)).toBe(one);
    expect(nextHiddenSet(one, 'Beck', false).size).toBe(0);
    expect(nextHiddenSet(empty, 'Beck', false)).toBe(empty);
  });

  it('reports more and hidden only for artist cards', () => {
    expect(feedbackEvent(artistCard, 'more_artist')).toBe('more');
    expect(feedbackEvent(artistCard, 'hide_artist')).toBe('hidden');
    expect(feedbackEvent(albumCard, 'hide_artist')).toBeNull();
  });

  it('builds the effect text from what the server changed', () => {
    const effect = { lifted: 2, hidden: 1, favouriteAdded: true, favouritesFull: false, ratingSentTo: ['Plexamp'] };
    expect(feedbackToastMessage('more_artist', 'Beck', effect)).toBe(
      'More like Beck · 2 similar artists lifted · added to favourites · rating sent to Plexamp',
    );
    expect(feedbackToastMessage('hide_artist', 'Beck', effect)).toBe('Not for me: Beck · 1 similar artist lowered');
    expect(
      feedbackToastMessage('more_artist', 'Beck', { ...effect, lifted: 0, favouriteAdded: false, favouritesFull: true, ratingSentTo: [] }),
    ).toBe('More like Beck · favourites full');
  });
});

describe('setup banner condition', () => {
  const setup = (over: Partial<MusicForMeSetup>): MusicForMeSetup => ({
    hasPicks: false,
    hasListens: false,
    listenbrainzConnected: false,
    ...over,
  });

  it('is hidden entirely without a taste source', () => {
    expect(musicSetupBanner({ tasteAvailable: false, onboardingDone: false, setup: setup({}), lbPromptDismissed: false })).toBeNull();
  });

  it('shows the pick banner while onboarding is not done, even if ListenBrainz is connected', () => {
    expect(
      musicSetupBanner({ tasteAvailable: true, onboardingDone: false, setup: setup({ listenbrainzConnected: true }), lbPromptDismissed: true }),
    ).toEqual({ kind: 'pick', listenbrainz: true });
  });

  it('shows the ListenBrainz nudge after onboarding, with the history wording when there are listens', () => {
    expect(
      musicSetupBanner({ tasteAvailable: true, onboardingDone: true, setup: setup({ hasListens: true }), lbPromptDismissed: false }),
    ).toEqual({ kind: 'listenbrainz', hasListens: true });
  });

  it('stays hidden once dismissed, connected, or while the state is unknown', () => {
    expect(musicSetupBanner({ tasteAvailable: true, onboardingDone: true, setup: setup({}), lbPromptDismissed: true })).toBeNull();
    expect(musicSetupBanner({ tasteAvailable: true, onboardingDone: true, setup: setup({ listenbrainzConnected: true }), lbPromptDismissed: false })).toBeNull();
    expect(musicSetupBanner({ tasteAvailable: true, onboardingDone: null, setup: null, lbPromptDismissed: false })).toBeNull();
  });
});

describe('banner art', () => {
  it('collects up to four distinct covers, artist covers first', () => {
    expect(bannerArtUrls(rows)).toEqual(['https://i/a.jpg', 'https://i/b.jpg', 'https://i/c.jpg']);
  });
});

describe('hide genre', () => {
  const rock = item({ id: 'r', itemType: 'artist', title: 'Rocker', artist: '', genres: ['Indie Rock', 'folk'] });
  const grows: MusicDiscoveryRow[] = [{ key: 'g', title: 'G', kind: 'g', items: [rock, albumCard, otherCard] }];

  it('removes cards with a hidden genre, case-insensitively, and keeps the rest', () => {
    const out = withoutHiddenArtists(grows, new Set(), new Set(['indie rock']));
    expect(out[0]?.items.map((i) => i.id)).toEqual(['b', 'c']);
    expect(isHiddenByFeedback(rock, new Set(), new Set(['folk']))).toBe(true);
    expect(isHiddenByFeedback(albumCard, new Set(), new Set(['folk']))).toBe(false);
  });

  it('restores cards when the genre leaves the set (failed save)', () => {
    const hidden = nextHiddenSet(new Set(), 'Indie Rock', true);
    expect(withoutHiddenArtists(grows, new Set(), hidden)[0]?.items).toHaveLength(2);
    const restored = nextHiddenSet(hidden, 'Indie Rock', false);
    expect(withoutHiddenArtists(grows, new Set(), restored)).toBe(grows);
  });

  it('reports no event for a genre choice', () => {
    expect(feedbackEvent(rock, 'hide_genre')).toBeNull();
  });
});

describe('in-place music request patching and onboarding cache', () => {
  afterEach(() => {
    clearMusicOnboardingCache();
    vi.unstubAllGlobals();
  });

  it('patches matching items to requested in place without touching unrelated rows', () => {
    const out = patchMusicRowsRequested(rows, (i) => i.id === 'b');
    expect(out[0]?.items.find((i) => i.id === 'b')).toMatchObject({
      requestStatus: 'requested',
      status: 'requested',
    });
    expect(out[0]?.items.find((i) => i.id === 'c')?.requestStatus).toBeNull();
    expect(out[1]?.items[0]?.requestStatus).toBe('requested');

    // No-op when nothing matches or already requested
    const second = patchMusicRowsRequested(out, (i) => i.id === 'b');
    expect(second[0]).toBe(out[0]);
    expect(second[1]).toBe(out[1]);
  });

  it('caches onboardingDone per user via prefetchMusicOnboarding', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            configured: true,
            accountLinked: true,
            artists: [],
            onboardingDone: false,
            shareRatings: false,
            ratingServers: [],
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        ),
      ),
    );
    expect(readCachedMusicOnboardingDone(5)).toBeNull();
    expect(await prefetchMusicOnboarding(5)).toBe(false);
    expect(readCachedMusicOnboardingDone(5)).toBe(false);
    expect(readCachedMusicOnboardingDone(6)).toBeNull();
  });
});
