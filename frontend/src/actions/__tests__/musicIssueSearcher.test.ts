import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MusicDiscoveryItem } from '@homelobby/shared';

const searchMusicUnified = vi.fn();
vi.mock('../../services', () => ({
  searchMusicUnified: (...args: unknown[]) => searchMusicUnified(...args),
}));

import { searcher } from '../../components/views/issues/searchers/music.searcher';

const COVER = '/api/requests/music/cover?path=%2Fc%2F1.jpg';

function item(overrides: Partial<MusicDiscoveryItem>): MusicDiscoveryItem {
  return {
    id: 'x',
    itemType: 'track',
    title: 'Aerodynamic',
    artist: 'Daft Punk',
    album: 'Discovery',
    coverUrl: COVER,
    releaseDate: null,
    status: null,
    requestStatus: null,
    ...overrides,
  };
}

async function descriptorFor(tracks: MusicDiscoveryItem[], albums: MusicDiscoveryItem[] = []) {
  searchMusicUnified.mockResolvedValue({ configured: true, albums, artists: [], tracks });
  const hits = await searcher.search('q', { signal: new AbortController().signal, providers: [] });
  const hit = hits[0];
  if (hit === undefined) throw new Error('no hit');
  return hit.toDescriptor();
}

describe('music issue searcher', () => {
  beforeEach(() => searchMusicUnified.mockReset());

  it('gives a track hit its album parent and cover when the album id is known', async () => {
    const d = await descriptorFor([item({ id: 't1', albumDiscoveryId: 'alb-9' })]);
    expect(d?.target).toMatchObject({
      kind: 'track',
      id: 't1',
      parent: { kind: 'album', id: 'alb-9' },
      posterUrl: COVER,
    });
  });

  it('leaves the parent off when the album id is missing', async () => {
    const d = await descriptorFor([item({ id: 't2', albumDiscoveryId: null })]);
    expect(d?.target).not.toHaveProperty('parent');
  });

  it('gives album hits the cover and no parent', async () => {
    const d = await descriptorFor([], [item({ id: 'a1', itemType: 'album', albumDiscoveryId: 'alb-1' })]);
    expect(d?.target).toMatchObject({ kind: 'album', id: 'alb-1', posterUrl: COVER });
    expect(d?.target).not.toHaveProperty('parent');
  });
});
