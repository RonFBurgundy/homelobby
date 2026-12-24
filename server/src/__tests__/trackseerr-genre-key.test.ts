import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '@homelobby/shared';
import type { MusicRequestProvider } from '../providers/index.js';
import {
  createTrackseerrMusicTasteSource,
  trackseerrGenreKey,
} from '../services/musicTaste/sources/trackseerr.js';

describe('trackseerrGenreKey', () => {
  it('matches TrackSeerr genre_key', () => {
    expect(trackseerrGenreKey('Nu-Disco')).toBe('nu disco');
    expect(trackseerrGenreKey('Électro_Pop')).toBe('electro pop');
    expect(trackseerrGenreKey('Ørsted/Æther')).toBe('orsted aether');
    expect(trackseerrGenreKey('  Trip   Hop ')).toBe('trip hop');
  });
});

describe('undoFeedback key', () => {
  const user = { id: 1 } as unknown as AuthUser;
  function setup() {
    const del = vi.fn().mockResolvedValue({});
    const source = createTrackseerrMusicTasteSource({ deleteTasteFeedback: del } as unknown as MusicRequestProvider);
    return { del, source };
  }
  it('normalises genre keys and leaves artist keys raw', async () => {
    const { del, source } = setup();
    await source.undoFeedback(user, 'hide_genre', 'Nu-Disco');
    await source.undoFeedback(user, 'like_genre', 'Électro_Pop');
    await source.undoFeedback(user, 'hide_artist', 'Beck/Odelay');
    expect(del.mock.calls.map((c) => c[2])).toEqual(['nu disco', 'electro pop', 'Beck/Odelay']);
  });
});
