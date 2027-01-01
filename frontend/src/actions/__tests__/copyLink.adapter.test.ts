import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bookRef,
  canDeepLink,
  discoverBookRef,
  formatTitleLink,
  musicRef,
  parseTitleLink,
  seerrRef,
} from '../../detail';
import { copyLinkAdapter, seerrMediaItemActionTarget, type TitleActionTarget } from '../index';
import { makeTestContext } from './__fixtures__/context';

const BASE = { origin: 'https://lobby.example', pathname: '/', search: '' };

const SAMPLE_DISCOVER_BOOK = {
  id: 'ol-1',
  provider: 'openlibrary' as const,
  title: 'Dune',
  authors: [],
  year: null,
  isbn: null,
  coverUrl: null,
  description: null,
  rating: null,
  seriesName: null,
  seriesPosition: null,
  genres: [],
};

function stubBrowser(writeText: (text: string) => Promise<void>): void {
  vi.stubGlobal('window', { location: { ...BASE } });
  vi.stubGlobal('navigator', { clipboard: { writeText } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('title deep links', () => {
  it('round-trips a ref through #/title/<provider>/<kind>/<id> and rejects malformed hashes', () => {
    const link = formatTitleLink(musicRef('album', 'a/b c'), BASE);
    expect(link).toBe('https://lobby.example/#/title/trackseerr/album/a%2Fb%20c');
    expect(parseTitleLink(link.slice(link.indexOf('#')))).toEqual({
      provider: 'trackseerr',
      kind: 'album',
      id: 'a/b c',
    });
    expect(parseTitleLink('#/discover')).toBeNull();
    expect(parseTitleLink('#/title/seerr/movie')).toBeNull();
    expect(parseTitleLink('#/title/Bad Provider/movie/1')).toBeNull();
    expect(parseTitleLink('#/title/seerr/movie/%E0%A4%A')).toBeNull();
  });

  it('only links windows a bare reference can reopen', () => {
    expect(canDeepLink(seerrRef('movie', 603))).toBe(true);
    expect(canDeepLink(musicRef('artist', 'x'))).toBe(true);
    expect(
      canDeepLink(
        bookRef({ id: 1, title: 'Dune', authors: [], summary: '', published: null, categories: [], hasCover: false, formats: [] }),
      ),
    ).toBe(true);
    expect(canDeepLink(discoverBookRef(SAMPLE_DISCOVER_BOOK))).toBe(false);
  });
});

describe('copyLinkAdapter', () => {
  const target = seerrMediaItemActionTarget({
    id: 603, mediaType: 'movie', title: 'The Matrix', overview: '', releaseDate: null,
    posterUrl: null, voteAverage: null, status: 'available',
  });

  it('is offered on the window surface, and copies the deep link with a toast', async () => {
    const writeText = vi.fn(async () => undefined);
    stubBrowser(writeText);
    const ctx = makeTestContext();
    const [item] = copyLinkAdapter.resolve(target, ctx);
    expect(item?.surfaces).toEqual(['window']);
    await item?.onRun?.();
    expect(writeText).toHaveBeenCalledWith('https://lobby.example/#/title/seerr/movie/603');
    expect(ctx.toast.success).toHaveBeenCalledWith('Link copied');
  });

  it('reports a failed copy instead of claiming success, and hides for unlinkable titles', async () => {
    stubBrowser(async () => {
      throw new Error('denied');
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const ctx = makeTestContext();
    const [item] = copyLinkAdapter.resolve(target, ctx);
    await item?.onRun?.();
    expect(ctx.toast.error).toHaveBeenCalledWith('Unable to copy the link.');
    expect(ctx.toast.success).not.toHaveBeenCalled();

    const seeded: TitleActionTarget = {
      ...target,
      detailRef: discoverBookRef(SAMPLE_DISCOVER_BOOK),
    };
    expect(copyLinkAdapter.matches(seeded)).toBe(false);
    expect(copyLinkAdapter.resolve(seeded, ctx)).toEqual([]);
  });
});
