import { describe, expect, it } from 'vitest';
import { Library } from 'lucide-react';
import { FEATURE_IDS } from '@homelobby/shared';
import '../../pages/builtin';
import {
  createDiscoverSectionRegistry,
  getDefaultDiscoverSections,
  type DiscoverSectionDef,
} from '..';

function section(over: Partial<DiscoverSectionDef> = {}): DiscoverSectionDef {
  return {
    filterId: 'music',
    id: 'library',
    label: 'Music library',
    icon: Library,
    order: 20,
    render: () => null,
    ...over,
  };
}

const ids = (defs: ReadonlyArray<DiscoverSectionDef>): string[] => defs.map((def) => def.id);

describe('discover section registry', () => {
  it('rejects a bad id and a duplicate filter + id, and frees it on release', () => {
    const registry = createDiscoverSectionRegistry();
    expect(() => registry.register(section({ id: 'Bad Id' }))).toThrow(/Invalid discover section id/);
    const release = registry.register(section());
    expect(() => registry.register(section())).toThrow(/Duplicate discover section/);
    registry.register(section({ filterId: 'books' }));
    release();
    release();
    expect(registry.forFilter('music', new Set())).toEqual([]);
    expect(ids(registry.forFilter('books', new Set()))).toEqual(['library']);
  });

  it('gates on features and sorts by order', () => {
    const registry = createDiscoverSectionRegistry();
    registry.register(section({ id: 'late', order: 30 }));
    registry.register(section({ id: 'gated', order: 10, requiresAnyFeature: ['x', 'y'] }));
    registry.register(section({ id: 'early', order: 5 }));

    expect(ids(registry.forFilter('music', new Set()))).toEqual(['early', 'late']);
    expect(ids(registry.forFilter('music', new Set(['y'])))).toEqual(['early', 'gated', 'late']);
    expect(registry.get('music', 'gated', new Set())).toBeUndefined();
    expect(registry.get('music', 'gated', new Set(['x']))?.id).toBe('gated');
  });

  it('takes a second integration on its own filter without touching the core', () => {
    const registry = createDiscoverSectionRegistry();
    registry.register(section());
    registry.register(
      section({ filterId: 'zines', id: 'shelves', requiresAnyFeature: ['fakezines'] }),
    );
    expect(ids(registry.forFilter('zines', new Set(['fakezines'])))).toEqual(['shelves']);
    expect(ids(registry.forFilter('music', new Set(['fakezines'])))).toEqual(['library']);
  });

  it('holds the three music sections the page modules register, each behind its own feature', () => {
    const registry = getDefaultDiscoverSections();
    const all = new Set<string>([FEATURE_IDS.music, FEATURE_IDS.musicLibrary]);
    expect(registry.forFilter('music', all).map((def) => [def.id, def.label])).toEqual([
      ['playlists', 'Playlists & mixes'],
      ['saved', 'Saved music'],
      ['library', 'Music library'],
    ]);
    expect(ids(registry.forFilter('music', new Set([FEATURE_IDS.musicLibrary])))).toEqual(['library']);
    expect(ids(registry.forFilter('music', new Set([FEATURE_IDS.music])))).toEqual(['playlists', 'saved']);
  });
});
