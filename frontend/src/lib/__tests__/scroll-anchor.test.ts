import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepInView, type ScrollAnchorNode } from '../index';

describe('keepInView', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('adjusts the nearest scrollable ancestor scrollTop by the top delta on rAF', () => {
    let top = 120;
    const scroller: ScrollAnchorNode & { scrollTop: number } = {
      scrollTop: 50,
      style: { overflowY: 'auto' },
      parentElement: null,
      getBoundingClientRect: () => ({ top: 0 }),
    };
    const wrapper: ScrollAnchorNode = {
      style: { overflowY: 'visible' },
      parentElement: scroller,
      getBoundingClientRect: () => ({ top: 0 }),
    };
    const el: ScrollAnchorNode = {
      parentElement: wrapper,
      getBoundingClientRect: () => ({ top }),
    };

    const queued: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      queued.push(cb);
      return queued.length;
    });

    keepInView(el, () => {
      top += 200;
    });

    expect(scroller.scrollTop).toBe(50);
    expect(queued).toHaveLength(1);
    queued[0]?.(16);
    expect(scroller.scrollTop).toBe(250);
  });

  it('falls back to window.scrollBy when no ancestor is scrollable', () => {
    let top = 400;
    const wrapper: ScrollAnchorNode = {
      style: { overflowY: 'visible' },
      parentElement: null,
      getBoundingClientRect: () => ({ top: 0 }),
    };
    const el: ScrollAnchorNode = {
      parentElement: wrapper,
      getBoundingClientRect: () => ({ top }),
    };

    const scrollBy = vi.fn();
    vi.stubGlobal('window', { scrollBy });
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(16);
      return 1;
    });

    keepInView(el, () => {
      top -= 150;
    });

    expect(scrollBy).toHaveBeenCalledWith(0, -150);
  });

  it('does not scroll when the element top does not move', () => {
    const scroller: ScrollAnchorNode & { scrollTop: number } = {
      scrollTop: 80,
      style: { overflowY: 'scroll' },
      parentElement: null,
      getBoundingClientRect: () => ({ top: 0 }),
    };
    const el: ScrollAnchorNode = {
      parentElement: scroller,
      getBoundingClientRect: () => ({ top: 100 }),
    };

    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(16);
      return 1;
    });

    keepInView(el, () => undefined);
    expect(scroller.scrollTop).toBe(80);
  });
});
