import { describe, expect, it } from 'vitest';
import { buildTuningLists } from '../tasteTuning';

describe('buildTuningLists', () => {
  it('is empty without settings', () => {
    expect(buildTuningLists(null)).toEqual({ hidden: [], leaning: [] });
  });

  it('lists hidden artists by key, hidden genres by name, and leaning artists', () => {
    const lists = buildTuningLists({
      likedGenres: [],
      suggestedGenres: [],
      hiddenArtists: [{ key: 'k1', name: 'Radiohead' }],
      hiddenGenres: ['Jazz'],
      moreArtists: [{ key: 'k2', name: 'Bjork' }],
    });
    expect(lists.hidden.map((e) => [e.kind, e.key, e.title, e.subtitle])).toEqual([
      ['hide_artist', 'k1', 'Radiohead', 'Artist'],
      ['hide_genre', 'Jazz', 'Jazz', 'Genre'],
    ]);
    expect(lists.leaning.map((e) => [e.kind, e.key])).toEqual([['more_artist', 'k2']]);
  });
});
