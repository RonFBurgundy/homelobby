import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeWindow, type FakeWindow } from '../../components/__tests__/fake-window';
import { formatRoute, initHistory, navigate, parseRoute, pushSubRoute, type NavRoute } from '..';
import { pushLayer, releaseLayer, resetLayersForTests } from '../layers';

const HOME: NavRoute = { tab: 'discover', filter: 'all' };
const FEED: NavRoute = { tab: 'discover', filter: 'music' };
const PLAYLISTS: NavRoute = { tab: 'discover', filter: 'music', section: 'playlists' };
const LIBRARY: NavRoute = { tab: 'discover', filter: 'music', section: 'library' };

let win: FakeWindow;

function start(hash: string): void {
  win = installFakeWindow(hash);
  initHistory(hash);
}

afterEach(() => {
  resetLayersForTests();
  vi.unstubAllGlobals();
});

describe('section routes', () => {
  it('round-trips a section, on the all filter too, and ignores a bad filter or id', () => {
    expect(parseRoute('#/discover/music/library')).toEqual(LIBRARY);
    expect(formatRoute(LIBRARY)).toBe('#/discover/music/library');
    expect(parseRoute('#/discover/all/x')).toEqual({ ...HOME, section: 'x' });
    expect(parseRoute('#/discover/bogus/x')).toEqual(HOME);
    expect(parseRoute('#/discover/music/no_underscore')).toEqual(FEED);
    expect(formatRoute({ tab: 'discover', filter: 'all', section: 'x' })).toBe('#/discover/all/x');
  });

  it('stacks an All section on home so Back and the All key both return there', async () => {
    start('#/discover');
    navigate({ tab: 'discover', filter: 'all', section: 'saved' });
    expect(win.currentHash()).toBe('#/discover/all/saved');
    // "See all" leaves for another filter's section; All then goes back to the plain feed.
    navigate({ tab: 'discover', filter: 'movies', section: 'watchlist' });
    expect(win.currentHash()).toBe('#/discover/movies/watchlist');
    navigate(HOME);
    await win.flush();
    expect(win.currentHash()).toBe('#/discover');
    expect(win.index()).toBe(0);
  });

  it('sends the former music pages into the Music tab', () => {
    expect(parseRoute('#/music')).toEqual(PLAYLISTS);
    expect(parseRoute('#/music-library')).toEqual(LIBRARY);
    start('#/discover');
    navigate({ tab: 'music-library', filter: 'all' });
    expect(win.currentHash()).toBe('#/discover/music/library');
  });

  it('sends the former books and audiobooks pages into their Discover tabs', () => {
    expect(parseRoute('#/books')).toEqual({ tab: 'discover', filter: 'books', section: 'library' });
    expect(parseRoute('#/audiobooks')).toEqual({
      tab: 'discover',
      filter: 'audiobooks',
      section: 'library',
    });
    const saved: NavRoute = { tab: 'discover', filter: 'books', section: 'saved' };
    expect(parseRoute('#/discover/books/saved')).toEqual(saved);
    expect(formatRoute(saved)).toBe('#/discover/books/saved');
    // The "Browse books" links ask for the tab by its old name.
    start('#/discover');
    navigate({ tab: 'books', filter: 'all' });
    expect(win.currentHash()).toBe('#/discover/books/library');
    navigate({ tab: 'audiobooks', filter: 'all' });
    expect(win.currentHash()).toBe('#/discover/audiobooks/library');
  });

  it('sends the former comics and podcasts pages into their Discover tabs', () => {
    for (const id of ['comics', 'podcasts']) {
      const route: NavRoute = { tab: 'discover', filter: id, section: 'library' };
      expect(parseRoute(`#/${id}`)).toEqual(route);
      expect(formatRoute(route)).toBe(`#/discover/${id}/library`);
    }
    // The "Browse comics" and "Browse podcasts" cards ask for the tab by its old name.
    start('#/discover');
    navigate({ tab: 'comics', filter: 'all' });
    expect(win.currentHash()).toBe('#/discover/comics/library');
    navigate({ tab: 'podcasts', filter: 'all' });
    expect(win.currentHash()).toBe('#/discover/podcasts/library');
  });

  it('stacks each section switch so Back retraces them', async () => {
    start('#/discover');
    navigate(FEED);
    navigate(PLAYLISTS);
    navigate(LIBRARY);
    expect(win.historyLength()).toBe(4);
    win.backSpy();
    await win.flush();
    expect(win.currentHash()).toBe('#/discover/music/playlists');
    win.backSpy();
    await win.flush();
    expect(win.currentHash()).toBe('#/discover/music');
    win.backSpy();
    await win.flush();
    expect(win.currentHash()).toBe('#/discover');
  });

  it('pops rather than pushes when a section is closed', async () => {
    start('#/discover');
    navigate(FEED);
    for (let i = 0; i < 3; i += 1) {
      navigate(LIBRARY);
      navigate(FEED);
      await win.flush();
    }
    expect(win.currentHash()).toBe('#/discover/music');
    expect(win.index()).toBe(1);
    expect(win.historyLength()).toBe(3);
  });

  it('goes all the way home from stacked sections, even after changing filter', async () => {
    start('#/discover');
    navigate(FEED);
    navigate(PLAYLISTS);
    navigate(LIBRARY);
    navigate({ tab: 'discover', filter: 'books' });
    navigate(HOME);
    await win.flush();
    expect(win.currentHash()).toBe('#/discover');
    expect(win.index()).toBe(0);
  });

  it('keeps the depth through a sub page pushed from a section', async () => {
    start('#/discover');
    navigate(FEED);
    navigate(LIBRARY);
    pushSubRoute('#/discover/browse/seerr-networks/213');
    navigate(HOME);
    await win.flush();
    expect(win.index()).toBe(0);
  });

  it('closes a deep-linked section onto the feed and still reaches home', async () => {
    start('#/discover/music/library');
    navigate(FEED);
    expect(win.currentHash()).toBe('#/discover/music');
    navigate(HOME);
    await win.flush();
    expect(win.currentHash()).toBe('');
    expect(win.index()).toBe(0);
  });

  it('stacks a hop between two filters section pages, so Back retraces it', async () => {
    const saved: NavRoute = { tab: 'discover', filter: 'all', section: 'saved' };
    const books: NavRoute = { tab: 'discover', filter: 'books', section: 'saved' };
    start('#/discover');
    navigate(saved);
    navigate(books);
    win.backSpy();
    await win.flush();
    expect(win.currentHash()).toBe('#/discover/all/saved');
    win.backSpy();
    await win.flush();
    expect(win.currentHash()).toBe('#/discover');

    navigate(saved);
    navigate(books);
    navigate(HOME);
    await win.flush();
    expect(win.index()).toBe(0);
  });

  it('waits for a released layer to pop before moving on', async () => {
    start('#/discover');
    navigate(FEED);
    const layer = pushLayer(() => undefined);
    releaseLayer(layer);
    await Promise.resolve();
    navigate({ tab: 'discover', filter: 'books' });
    await win.flush();
    expect(win.currentHash()).toBe('#/discover/books');
    expect(win.index()).toBe(1);
  });

  it('pushes a sub page only after a released layer has popped', async () => {
    start('#/discover');
    navigate(FEED);
    releaseLayer(pushLayer(() => undefined));
    await Promise.resolve();
    pushSubRoute('#/discover/browse/seerr-networks/213');
    await win.flush();
    expect(win.currentHash()).toBe('#/discover/browse/seerr-networks/213');
    win.backSpy();
    await win.flush();
    expect(win.currentHash()).toBe('#/discover/music');
  });

  it('gives a layer opened during that pop its own entry once it lands', async () => {
    start('#/discover');
    const first = pushLayer(() => undefined);
    releaseLayer(first);
    await Promise.resolve();
    let closed = false;
    pushLayer(() => {
      closed = true;
    });
    await win.flush();
    expect(closed).toBe(false);
    expect(win.index()).toBe(1);
    win.backSpy();
    await win.flush();
    expect(closed).toBe(true);
    expect(win.index()).toBe(0);
  });
});
