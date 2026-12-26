import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { BookItem } from '@homelobby/shared';

const h = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  lastDeps: [] as Array<readonly unknown[] | undefined>,
  effectCursor: 0,
  pending: [] as Array<{ index: number; fn: () => void | (() => void) }>,
  cleanups: [] as Array<(() => void) | undefined>,
}));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)): [T, (v: T | ((prev: T) => T)) => void] => {
      const i = h.cursor++;
      if (!(i in h.slots)) {
        h.slots[i] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      return [
        h.slots[i] as T,
        (v: T | ((prev: T) => T)) => {
          h.slots[i] = typeof v === 'function' ? (v as (prev: T) => T)(h.slots[i] as T) : v;
        },
      ];
    },
    useRef: <T,>(initial: T): { current: T } => {
      const i = h.cursor++;
      if (!(i in h.slots)) h.slots[i] = { current: initial };
      return h.slots[i] as { current: T };
    },
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => {
      const i = h.effectCursor++;
      const prev = h.lastDeps[i];
      const changed =
        !deps || !prev || deps.length !== prev.length || deps.some((d, n) => !Object.is(d, prev[n]));
      if (changed) {
        h.lastDeps[i] = deps;
        h.pending.push({ index: i, fn });
      }
    },
  };
});

import { useInViewOnce } from '../useInViewOnce';
import { BookCoverCard } from '../../components/media';

function resetHookSlots(): void {
  for (const cleanup of h.cleanups) cleanup?.();
  h.slots.length = 0;
  h.cursor = 0;
  h.lastDeps.length = 0;
  h.effectCursor = 0;
  h.pending.length = 0;
  h.cleanups.length = 0;
}

function flushEffects(): void {
  const queue = h.pending.splice(0, h.pending.length);
  for (const item of queue) {
    const cleanup = item.fn();
    if (typeof cleanup === 'function') {
      h.cleanups.push(cleanup);
    }
  }
}

function fakeElement(parent: Element | null = null): Element {
  return { parentElement: parent } as unknown as Element;
}

interface MockObserverRecord {
  readonly root: Element | Document | null | undefined;
  readonly rootMargin: string | undefined;
  readonly callback: IntersectionObserverCallback;
  readonly observed: Set<Element>;
  readonly disconnect: Mock<() => void>;
  readonly unobserve: Mock<(el: Element) => void>;
}

function installMockIO(): MockObserverRecord[] {
  const records: MockObserverRecord[] = [];

  class MockIntersectionObserver {
    private readonly record: MockObserverRecord;

    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      const observed = new Set<Element>();
      const unobserve = vi.fn((el: Element) => {
        observed.delete(el);
      });
      const disconnect = vi.fn(() => {
        observed.clear();
      });
      this.record = {
        root: options?.root,
        rootMargin: options?.rootMargin,
        callback,
        observed,
        disconnect,
        unobserve,
      };
      records.push(this.record);
    }

    observe(el: Element): void {
      this.record.observed.add(el);
    }

    unobserve(el: Element): void {
      this.record.unobserve(el);
    }

    disconnect(): void {
      this.record.disconnect();
    }
  }

  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
  return records;
}

describe('useInViewOnce', () => {
  beforeEach(() => {
    resetHookSlots();
  });

  afterEach(() => {
    resetHookSlots();
    vi.unstubAllGlobals();
  });

  it('returns inView = true when IntersectionObserver is unavailable', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const [, inView] = useInViewOnce<HTMLDivElement>();
    expect(inView).toBe(true);
  });

  it('registers one shared observer per (root, rootMargin) pair and flips to true on intersection', () => {
    const records = installMockIO();
    const scrollRoot = fakeElement(null);
    const el1 = fakeElement(scrollRoot);
    const el2 = fakeElement(scrollRoot);
    const el3 = fakeElement(scrollRoot);

    vi.stubGlobal('window', {
      getComputedStyle: (el: Element) => ({
        overflowY: el === scrollRoot ? 'auto' : 'visible',
      }),
    });

    // Consumer 1 (default 600px 0px)
    const [ref1, inView1] = useInViewOnce<Element>();
    expect(inView1).toBe(false);
    (ref1 as { current: Element | null }).current = el1;
    flushEffects();

    // Reset cursor for a second independent component slot
    h.slots.length = 0;
    h.cursor = 0;
    h.lastDeps.length = 0;
    h.effectCursor = 0;

    // Consumer 2 (same root & margin -> reuses observer)
    const [ref2, inView2] = useInViewOnce<Element>();
    expect(inView2).toBe(false);
    (ref2 as { current: Element | null }).current = el2;
    flushEffects();

    expect(records).toHaveLength(1);
    expect(records[0]?.root).toBe(scrollRoot);
    expect(records[0]?.rootMargin).toBe('600px 0px');
    expect(records[0]?.observed.has(el1)).toBe(true);
    expect(records[0]?.observed.has(el2)).toBe(true);

    // Consumer 3 (different rootMargin -> new observer)
    h.slots.length = 0;
    h.cursor = 0;
    h.lastDeps.length = 0;
    h.effectCursor = 0;

    const [ref3] = useInViewOnce<Element>({ rootMargin: '100px 0px' });
    (ref3 as { current: Element | null }).current = el3;
    flushEffects();

    expect(records).toHaveLength(2);
    expect(records[1]?.rootMargin).toBe('100px 0px');

    // Trigger intersection on el2
    const observer = records[0]!;
    observer.callback(
      [{ target: el2, isIntersecting: true, intersectionRatio: 1 } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    expect(observer.unobserve).toHaveBeenCalledWith(el2);
    expect(observer.observed.has(el2)).toBe(false);
    expect(observer.observed.has(el1)).toBe(true);
  });
});

describe('BookCoverCard lazy loading', () => {
  const sampleBook: BookItem = {
    id: 42,
    title: 'Dune',
    authors: ['Frank Herbert'],
    summary: '',
    published: '1965',
    categories: [],
    hasCover: true,
    formats: [{ format: 'epub', mimeType: 'application/epub+zip' }],
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders src during static render when IntersectionObserver is unavailable', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const html = renderToStaticMarkup(<BookCoverCard book={sampleBook} onOpen={vi.fn()} />);
    expect(html).toContain('src="/api/books/42/cover?size=thumb"');
    expect(html).toContain('aspect-[2/3]');
  });

  it('omits src while keeping the aspect box when IntersectionObserver is present and not yet intersecting', () => {
    installMockIO();
    const html = renderToStaticMarkup(<BookCoverCard book={sampleBook} onOpen={vi.fn()} />);
    expect(html).not.toContain('src=');
    expect(html).toContain('aspect-[2/3]');

    const priorityHtml = renderToStaticMarkup(
      <BookCoverCard book={sampleBook} priority onOpen={vi.fn()} />,
    );
    expect(priorityHtml).toContain('src="/api/books/42/cover?size=thumb"');
  });
});
