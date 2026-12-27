import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ArtistSuggestion, FavoriteArtist, MusicDiscoveryItem, TasteSettings } from '@homelobby/shared';
import {
  GenreChoiceGrid,
  LISTENBRAINZ_HISTORY_NUDGE,
  PickArtistsBanner,
  TasteSetupLine,
  genreOptionsFor,
  mergeSuggestions,
  nextGenreChoice,
  picksChanged,
  shouldSaveBeforeNext,
  tasteSetupNeeds,
} from '../music';
import { MusicCoverCard, musicFeedbackMenuItems } from '../media';

const fav = (name: string, rating = 5, deezerId = ''): FavoriteArtist => ({ name, deezerId, imageUrl: '', rating });
const sug = (name: string, deezerId = ''): ArtistSuggestion => ({ name, deezerId, imageUrl: '' });

describe('picker flow helpers', () => {
  it('detects changed picks, ratings and the share switch', () => {
    const saved = [fav('A', 5, '1'), fav('B', 4)];
    expect(picksChanged(saved, saved, false, false)).toBe(false);
    expect(picksChanged(saved, [fav('A', 5, '1')], false, false)).toBe(true);
    expect(picksChanged(saved, [fav('A', 3, '1'), fav('B', 4)], false, false)).toBe(true);
    expect(picksChanged(saved, saved, true, false)).toBe(true);
  });

  it('saves before Next only when something changed and onboarding has picks', () => {
    expect(shouldSaveBeforeNext('onboarding', true, 0)).toBe(false);
    expect(shouldSaveBeforeNext('onboarding', true, 2)).toBe(true);
    expect(shouldSaveBeforeNext('edit', true, 0)).toBe(true);
    expect(shouldSaveBeforeNext('edit', false, 3)).toBe(false);
  });

  it('merges suggestions keeping order and dropping duplicates by id or name', () => {
    const current = [sug('A', '1'), sug('B')];
    expect(mergeSuggestions(current, [sug('a2', '1'), sug(' b '), sug('C')]).map((s) => s.name)).toEqual(['A', 'B', 'C']);
    expect(mergeSuggestions(current, [sug('A', '1')])).toBe(current);
  });

  it('offers suggested, liked and hidden genres once each', () => {
    const settings: TasteSettings = {
      likedGenres: ['rock'],
      hiddenGenres: ['jazz'],
      moreArtists: [],
      hiddenArtists: [],
      suggestedGenres: ['pop', 'rock'],
    };
    expect(genreOptionsFor(settings)).toEqual(['pop', 'rock', 'jazz']);
    expect(genreOptionsFor(null)).toEqual([]);
  });

  it('cycles neutral, liked, hidden, neutral', () => {
    expect(nextGenreChoice('neutral')).toBe('liked');
    expect(nextGenreChoice('liked')).toBe('hidden');
    expect(nextGenreChoice('hidden')).toBe('neutral');
  });
});

describe('taste setup rendering', () => {
  it('maps setup into needs', () => {
    expect(tasteSetupNeeds(null)).toEqual({ picks: false, listenbrainz: false, listenbrainzHasListens: false });
    expect(tasteSetupNeeds({ hasPicks: false, hasListens: false, listenbrainzConnected: false })).toEqual({
      picks: true,
      listenbrainz: true,
      listenbrainzHasListens: false,
    });
    expect(tasteSetupNeeds({ hasPicks: false, hasListens: true, listenbrainzConnected: true }).picks).toBe(false);
  });

  it('renders genre chips with their spoken state', () => {
    const html = renderToStaticMarkup(
      <GenreChoiceGrid genres={['rock', 'jazz', 'pop']} liked={new Set(['rock'])} hidden={new Set(['jazz'])} onCycle={() => undefined} />,
    );
    expect(html).toContain('aria-label="rock: liked"');
    expect(html).toContain('aria-label="jazz: hidden"');
    expect(html).toContain('aria-label="pop: not chosen"');
    expect(html).toContain('line-through');
  });

  it('renders the pick banner with both actions and the history nudge text', () => {
    const html = renderToStaticMarkup(
      <PickArtistsBanner
        onStart={() => undefined}
        onDismiss={() => undefined}
        artUrls={[]}
        listenBrainz={{ connected: false, onSetup: () => undefined }}
      />,
    );
    expect(html).toContain('Make Discover yours');
    expect(html).toContain('Pick artists');
    expect(html).toContain('Connect ListenBrainz');
    expect(html).toContain('aria-label="Not now"');
    const withImport = renderToStaticMarkup(
      <PickArtistsBanner
        onStart={() => undefined}
        onDismiss={() => undefined}
        artUrls={[]}
        onImportHistory={() => undefined}
      />,
    );
    expect(withImport).toContain('Import listening history');
    const nudge = renderToStaticMarkup(
      <PickArtistsBanner onDismiss={() => undefined} artUrls={[]} message={LISTENBRAINZ_HISTORY_NUDGE} />,
    );
    expect(nudge).toContain('Connect ListenBrainz for picks from your full history');
  });

  it('renders the setup line only for what applies', () => {
    expect(renderToStaticMarkup(<TasteSetupLine showListenBrainz={false} onSetupListenBrainz={() => undefined} />)).toBe('');
    const html = renderToStaticMarkup(
      <TasteSetupLine showPicks showListenBrainz onPickArtists={() => undefined} onSetupListenBrainz={() => undefined} />,
    );
    expect(html).toContain('Pick a few artists you love to tailor Discover and your mixes');
    expect(html).toContain('Connect ListenBrainz so your listening shapes Discover');
  });
});

describe('music cover card feedback menu', () => {
  const album: MusicDiscoveryItem = {
    id: 'a1',
    itemType: 'album',
    title: 'Odelay',
    artist: 'Beck',
    album: null,
    coverUrl: null,
    releaseDate: null,
    status: null,
    requestStatus: null,
  };

  it('lists More like and Not for me for the credited artist', () => {
    const calls: string[] = [];
    const items = musicFeedbackMenuItems(album, (k) => calls.push(k));
    expect(items.map((i) => i.label)).toEqual(['More like Beck', 'Not for me']);
    items.forEach((i) => i.onSelect());
    expect(calls).toEqual(['more_artist', 'hide_artist']);
  });

  it('adds up to three capitalised Hide {genre} items and sends the raw genre', () => {
    const calls: Array<[string, string | undefined]> = [];
    const items = musicFeedbackMenuItems(
      { ...album, genres: ['indie rock', ' folk ', '', 'trip-hop', 'jazz'] },
      (k, g) => calls.push([k, g]),
    );
    expect(items.map((i) => i.label)).toEqual([
      'More like Beck',
      'Not for me',
      'Hide Indie Rock',
      'Hide Folk',
      'Hide Trip-Hop',
    ]);
    items[2]?.onSelect();
    expect(calls).toEqual([['hide_genre', 'indie rock']]);
  });

  it('names an artist card by its own title and offers nothing without a name', () => {
    expect(musicFeedbackMenuItems({ ...album, itemType: 'artist', title: 'Beck', artist: '' }, () => undefined)[0]?.label).toBe('More like Beck');
    expect(musicFeedbackMenuItems({ ...album, artist: '' }, () => undefined)).toEqual([]);
  });

  it('keeps album cards clean with no overflow menu or card tool buttons', () => {
    const withFeedback = renderToStaticMarkup(
      <MusicCoverCard item={album} onOpenDetail={() => undefined} showRequestAction={false} onFeedback={() => undefined} />,
    );
    expect(withFeedback).not.toContain('aria-haspopup="menu"');
    expect(withFeedback).not.toContain('data-art-zone="menu"');
    expect(withFeedback).not.toContain('data-art-zone="tools"');
    const without = renderToStaticMarkup(
      <MusicCoverCard item={album} onOpenDetail={() => undefined} showRequestAction={false} />,
    );
    expect(without).not.toContain('aria-haspopup="menu"');
    expect(without).not.toContain('data-art-zone="menu"');
  });
});
