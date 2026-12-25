import { describe, expect, it, vi } from 'vitest';
import { TasteHiddenStore } from '../tasteHiddenStore';

const settings = {
  hiddenArtists: [{ key: 'a1', name: 'Radiohead' }],
  hiddenGenres: ['Jazz'],
};

describe('TasteHiddenStore', () => {
  it('hides and unhides case-insensitively and notifies subscribers', () => {
    const store = new TasteHiddenStore();
    const listener = vi.fn();
    store.subscribe(listener);
    store.hide(1, 'artist', '  Björk ');
    expect(store.getSnapshot().artists.has('björk')).toBe(true);
    store.hide(1, 'genre', 'Trip Hop');
    expect(store.getSnapshot().genres.has('trip hop')).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
    store.hide(1, 'artist', 'BJÖRK');
    expect(listener).toHaveBeenCalledTimes(2);
    store.unhide(1, 'artist', 'björk');
    expect(store.getSnapshot().artists.has('björk')).toBe(false);
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('seeds from settings and keeps hides made before the answer arrived', () => {
    const store = new TasteHiddenStore();
    store.hide(1, 'artist', 'Early');
    expect(store.isSeeded(1)).toBe(false);
    store.seed(1, settings);
    expect(store.isSeeded(1)).toBe(true);
    const snap = store.getSnapshot();
    expect([...snap.artists].sort()).toEqual(['early', 'radiohead']);
    expect([...snap.genres]).toEqual(['jazz']);
  });

  it('clears everything when the user changes', () => {
    const store = new TasteHiddenStore();
    store.seed(1, settings);
    store.setOwner(2);
    expect(store.getSnapshot().artists.size).toBe(0);
    expect(store.isSeeded(2)).toBe(false);
    store.hide(2, 'artist', 'X');
    store.hide(null, 'artist', 'Y');
    expect([...store.getSnapshot().artists]).toEqual(['y']);
  });

  it('ignores blank names', () => {
    const store = new TasteHiddenStore();
    const before = store.getSnapshot();
    store.hide(1, 'artist', '   ');
    expect(store.getSnapshot()).toStrictEqual(before);
  });
});
