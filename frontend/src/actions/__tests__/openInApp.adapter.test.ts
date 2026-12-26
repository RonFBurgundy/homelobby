import { describe, expect, it, vi, type Mock } from 'vitest';
import type { ResolvedTitleLink, TitleLinkTarget } from '@homelobby/shared';
import {
  createDefaultTitleActionRegistry,
  musicLibraryAlbumActionTarget,
  openInAppAdapter,
  seerrMediaItemActionTarget,
  titleLinkTargetFor,
  type TitleActionTarget,
} from '../index';
import { makeTestContext } from './__fixtures__/context';

const MOVIE_ITEM = {
  id: 603,
  mediaType: 'movie' as const,
  title: 'The Matrix',
  overview: '',
  releaseDate: '1999-03-31',
  posterUrl: null,
  voteAverage: 8.2,
  status: 'available' as const,
};

function lookup(link: ResolvedTitleLink | null): { get: Mock<(target: TitleLinkTarget) => ResolvedTitleLink | null> } {
  return { get: vi.fn((_target: TitleLinkTarget) => link) };
}

describe('openInAppAdapter', () => {
  const target = seerrMediaItemActionTarget(MOVIE_ITEM);

  it('is hidden until a link resolves and when the server has no url for the viewer', () => {
    expect(openInAppAdapter.resolve(target, makeTestContext({ titleLinks: lookup(null) }))).toEqual([]);
    const noUrl = lookup({ integration: 'seerr', kind: 'movie', id: '603', url: null, label: null });
    expect(openInAppAdapter.resolve(target, makeTestContext({ titleLinks: noUrl }))).toEqual([]);
  });

  it('shows the server label as an external link on the window and row surfaces only', () => {
    const titleLinks = lookup({
      integration: 'seerr',
      kind: 'movie',
      id: '603',
      url: 'https://jellyfin.example/web/#/details?id=abc',
      label: 'Open in Jellyfin',
    });
    const ctx = makeTestContext({ titleLinks });
    const [item] = openInAppAdapter.resolve(target, ctx);
    expect(titleLinks.get).toHaveBeenCalledWith({ integration: 'seerr', kind: 'movie', id: '603' });
    expect(item).toMatchObject({
      id: 'open-in-app',
      label: 'Open in Jellyfin',
      href: 'https://jellyfin.example/web/#/details?id=abc',
      external: true,
      availability: { state: 'enabled' },
    });
    expect(item?.surfaces).toEqual(['window', 'row-tools']);

    const registry = createDefaultTitleActionRegistry();
    for (const surface of ['window', 'row-tools'] as const) {
      expect(registry.resolve(target, surface, ctx).map((i) => i.id)).toContain('open-in-app');
    }
    expect(registry.resolve(target, 'modal-formats', ctx).map((i) => i.id)).not.toContain('open-in-app');
  });

  it('asks about library items by their raw ids and kinds, not the composite window ids', () => {
    const album = musicLibraryAlbumActionTarget({
      sourceId: 'navidrome',
      id: 'al-1',
      title: 'Odelay',
      artist: 'Beck',
      artistId: 'ar-1',
      year: 1996,
      genres: [],
      trackCount: 12,
      durationSeconds: null,
      coverUrl: null,
      musicBrainzId: null,
    });
    expect(titleLinkTargetFor(album)).toEqual({ integration: 'navidrome', kind: 'album', id: 'al-1' });
  });

  it('maps a request row to the media title it stands for, and honours an explicit linkRef', () => {
    const row: TitleActionTarget = {
      integration: 'seerr',
      kind: 'media-request',
      id: '7',
      title: 'Dune',
      payload: { record: { id: 7, mediaType: 'movie', mediaId: 438631, title: 'Dune', status: 'pending', mediaStatus: 'unknown', seasons: [] } },
    };
    expect(titleLinkTargetFor(row)).toEqual({ integration: 'seerr', kind: 'movie', id: '438631' });
    expect(titleLinkTargetFor({ ...row, linkRef: null })).toBeNull();
    expect(titleLinkTargetFor({ ...row, linkRef: { integration: 'a', kind: 'b', id: 'c' } })).toEqual({
      integration: 'a',
      kind: 'b',
      id: 'c',
    });
  });
});
