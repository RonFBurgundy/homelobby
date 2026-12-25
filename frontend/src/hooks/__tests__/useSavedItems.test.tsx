import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SavedItem } from '@homelobby/shared';
import { keepKind, useSavedItems, type UseSavedItemsResult } from '../useSavedItems';

const entry = (kind: SavedItem['kind'], itemId: string): SavedItem => ({
  kind,
  itemId,
  title: itemId,
  authors: [],
  coverUrl: null,
  savedAt: '2026-01-01T00:00:00.000Z',
});

describe('keepKind', () => {
  it('keeps only items of the requested kind', () => {
    const items = [entry('comic', 'a'), entry('podcast', 'b'), entry('comic', 'c')];
    expect(keepKind(items, 'comic').map((item) => item.itemId)).toEqual(['a', 'c']);
  });
});

describe('useSavedItems initial state', () => {
  it('starts with nothing saved and no error', () => {
    let result: UseSavedItemsResult | undefined;
    function Probe(): null {
      result = useSavedItems('comic', { userId: 1, csrfToken: 't', noun: 'comic', logTag: 'T' });
      return null;
    }
    renderToStaticMarkup(<Probe />);
    expect(result?.saved).toEqual([]);
    expect(result?.error).toBeNull();
    expect(result?.isSaved('a')).toBe(false);
  });
});
