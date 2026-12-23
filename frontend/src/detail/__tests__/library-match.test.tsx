import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryFormatMatch } from '@homelobby/shared';

type EffectFn = () => void | (() => void);

const harness = vi.hoisted(() => {
  interface Slot {
    deps?: ReadonlyArray<unknown>;
    cleanup?: void | (() => void);
  }
  return {
    refs: [] as Array<{ current: unknown }>,
    slots: [] as Slot[],
    pending: [] as Array<() => void>,
    refIdx: 0,
    effIdx: 0,
  };
});

const navigateMock = vi.hoisted(() => vi.fn());

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useRef: <T,>(initial: T): { current: T } => {
      const i = harness.refIdx;
      harness.refIdx += 1;
      harness.refs[i] ??= { current: initial };
      return harness.refs[i] as { current: T };
    },
    useEffect: (fn: EffectFn, deps?: ReadonlyArray<unknown>): void => {
      const i = harness.effIdx;
      harness.effIdx += 1;
      const slot = (harness.slots[i] ??= {});
      const changed = !slot.deps || !deps || slot.deps.some((dep, k) => !Object.is(dep, deps[k]));
      if (!changed) return;
      harness.pending.push(() => {
        if (typeof slot.cleanup === 'function') slot.cleanup();
        slot.deps = deps;
        slot.cleanup = fn();
      });
    },
  };
});

vi.mock('../../navigation/history', () => ({
  navigate: navigateMock,
}));

import {
  libraryMatchPageFor,
  registerLibraryMatchTarget,
  requestLibraryOpen,
  takeLibraryOpen,
  usePendingLibraryOpen,
  type LibraryOpenRequest,
  type UsePendingLibraryOpenOptions,
} from '../index';

class MountedConsumer<T> {
  private readonly refs: Array<{ current: unknown }> = [];
  private readonly slots: Array<{
    deps?: ReadonlyArray<unknown>;
    cleanup?: void | (() => void);
  }> = [];

  render(format: string, opts: UsePendingLibraryOpenOptions<T>): void {
    harness.refs = this.refs;
    harness.slots = this.slots;
    harness.refIdx = 0;
    harness.effIdx = 0;
    harness.pending = [];
    usePendingLibraryOpen(format, opts);
    for (const run of harness.pending) run();
  }

  unmount(): void {
    for (const slot of this.slots) {
      if (typeof slot.cleanup === 'function') slot.cleanup();
      slot.cleanup = undefined;
      slot.deps = undefined;
    }
  }
}

interface FakeItem {
  readonly id: string;
  readonly title: string;
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const AUDIOBOOK_MATCH: LibraryFormatMatch = {
  format: 'audiobook',
  sourceId: 'audiobookshelf',
  externalId: 'ab-42',
};

const EBOOK_MATCH: LibraryFormatMatch = {
  format: 'ebook',
  sourceId: 'calibre-web',
  externalId: '77',
};

describe('libraryMatch store and target registry', () => {
  beforeEach(() => {
    navigateMock.mockReset();
    takeLibraryOpen('ebook');
    takeLibraryOpen('audiobook');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registers built-in ebook and audiobook targets and navigates on requestLibraryOpen', () => {
    expect(libraryMatchPageFor('ebook')).toBe('books');
    expect(libraryMatchPageFor('audiobook')).toBe('audiobooks');

    const okAudio = requestLibraryOpen({
      match: AUDIOBOOK_MATCH,
      title: 'Project Hail Mary',
      authors: ['Andy Weir'],
    });
    expect(okAudio).toBe(true);
    expect(navigateMock).toHaveBeenCalledWith({ tab: 'audiobooks', filter: 'all' });

    const okEbook = requestLibraryOpen({
      match: EBOOK_MATCH,
      title: 'Dune',
      authors: ['Frank Herbert'],
    });
    expect(okEbook).toBe(true);
    expect(navigateMock).toHaveBeenLastCalledWith({ tab: 'books', filter: 'all' });
  });

  it('returns false and does not navigate for an unregistered format', () => {
    expect(libraryMatchPageFor('unregistered-format')).toBeUndefined();
    const ok = requestLibraryOpen({
      match: { format: 'unregistered-format', sourceId: 'other', externalId: 'x1' },
      title: 'Unknown Format Item',
      authors: [],
    });
    expect(ok).toBe(false);
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it('takeLibraryOpen only yields for the matching format and clears the pending request', () => {
    const req: LibraryOpenRequest = {
      match: AUDIOBOOK_MATCH,
      title: 'Project Hail Mary',
      authors: ['Andy Weir'],
    };
    requestLibraryOpen(req);

    expect(takeLibraryOpen('ebook')).toBeNull();
    expect(takeLibraryOpen('audiobook')).toEqual(req);
    expect(takeLibraryOpen('audiobook')).toBeNull();
  });
});

describe('usePendingLibraryOpen', () => {
  beforeEach(() => {
    navigateMock.mockReset();
    takeLibraryOpen('ebook');
    takeLibraryOpen('audiobook');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens an already-loaded item immediately without calling search', () => {
    const loadedItem: FakeItem = { id: 'ab-42', title: 'Project Hail Mary' };
    const search = vi.fn(async () => [] as readonly FakeItem[]);
    const open = vi.fn();

    requestLibraryOpen({
      match: AUDIOBOOK_MATCH,
      title: 'Project Hail Mary',
      authors: ['Andy Weir'],
    });

    const consumer = new MountedConsumer<FakeItem>();
    consumer.render('audiobook', {
      loadedItems: [{ id: 'ab-1', title: 'Other' }, loadedItem],
      idOf: (item) => item.id,
      search,
      open,
    });

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(loadedItem);
    expect(search).not.toHaveBeenCalled();
    consumer.unmount();
  });

  it('falls back to search when item is not loaded and opens the matching id', async () => {
    const remoteMatch: FakeItem = { id: '77', title: 'Dune' };
    const search = vi.fn(async (_req: LibraryOpenRequest) => [
      { id: '12', title: 'Dune Messiah' },
      remoteMatch,
    ]);
    const open = vi.fn();

    requestLibraryOpen({
      match: EBOOK_MATCH,
      title: 'Dune',
      authors: ['Frank Herbert'],
    });

    const consumer = new MountedConsumer<FakeItem>();
    consumer.render('ebook', {
      loadedItems: [{ id: '1', title: 'Foundation' }],
      idOf: (item) => item.id,
      search,
      open,
    });

    expect(search).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledWith({
      match: EBOOK_MATCH,
      title: 'Dune',
      authors: ['Frank Herbert'],
    });
    await flush();

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(remoteMatch);
    consumer.unmount();
  });

  it('warns and does not throw when neither loadedItems nor search finds the externalId', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const search = vi.fn(async () => [{ id: 'ab-999', title: 'Unrelated' }]);
    const open = vi.fn();

    requestLibraryOpen({
      match: AUDIOBOOK_MATCH,
      title: 'Project Hail Mary',
      authors: ['Andy Weir'],
    });

    const consumer = new MountedConsumer<FakeItem>();
    consumer.render('audiobook', {
      loadedItems: [],
      idOf: (item) => item.id,
      search,
      open,
    });

    await flush();

    expect(open).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith('[library-match] matched item not found', {
      format: 'audiobook',
      externalId: 'ab-42',
    });
    consumer.unmount();
  });

  it('does not call open after unmount when an async search finishes late', async () => {
    let resolveSearch: ((items: readonly FakeItem[]) => void) | undefined;
    const search = vi.fn(
      () =>
        new Promise<readonly FakeItem[]>((resolve) => {
          resolveSearch = resolve;
        }),
    );
    const open = vi.fn();

    requestLibraryOpen({
      match: AUDIOBOOK_MATCH,
      title: 'Project Hail Mary',
      authors: ['Andy Weir'],
    });

    const consumer = new MountedConsumer<FakeItem>();
    consumer.render('audiobook', {
      loadedItems: [],
      idOf: (item) => item.id,
      search,
      open,
    });

    consumer.unmount();
    resolveSearch?.([{ id: 'ab-42', title: 'Project Hail Mary' }]);
    await flush();

    expect(open).not.toHaveBeenCalled();
  });

  it('is integration-agnostic: registering a third format navigates and opens via its consumer with no core edits', async () => {
    const unregister = registerLibraryMatchTarget('comic', 'comics');
    try {
      const comicItem: FakeItem = { id: 'comic-9', title: 'Saga Vol. 1' };
      const open = vi.fn();
      const search = vi.fn(async () => [comicItem]);

      const consumer = new MountedConsumer<FakeItem>();
      consumer.render('comic', {
        loadedItems: [],
        idOf: (item) => item.id,
        search,
        open,
      });

      const requested = requestLibraryOpen({
        match: { format: 'comic', sourceId: 'komga', externalId: 'comic-9' },
        title: 'Saga Vol. 1',
        authors: ['Brian K. Vaughan'],
      });

      expect(requested).toBe(true);
      expect(navigateMock).toHaveBeenCalledWith({ tab: 'comics', filter: 'all' });

      await flush();

      expect(search).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenCalledWith(comicItem);
      consumer.unmount();
    } finally {
      unregister();
    }
    expect(libraryMatchPageFor('comic')).toBeUndefined();
  });
});

describe('usePendingLibraryOpen search titles and re-queue', () => {
  beforeEach(() => {
    navigateMock.mockReset();
    takeLibraryOpen('ebook');
    takeLibraryOpen('audiobook');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("searches with the matched item's own title instead of the source title", async () => {
    const target: FakeItem = { id: 'ab-42', title: 'Artemis' };
    const search = vi.fn(async (req: LibraryOpenRequest) =>
      req.title === 'Artemis' ? [target] : ([] as readonly FakeItem[]),
    );
    const open = vi.fn();

    requestLibraryOpen({
      match: { ...AUDIOBOOK_MATCH, title: 'Artemis' },
      title: 'Artemis: A Novel',
      authors: ['Andy Weir'],
    });

    const consumer = new MountedConsumer<FakeItem>();
    consumer.render('audiobook', { loadedItems: [], idOf: (i) => i.id, search, open });
    await flush();

    expect(search).toHaveBeenCalledTimes(1);
    expect(search.mock.calls[0]?.[0].title).toBe('Artemis');
    expect(open).toHaveBeenCalledWith(target);
    consumer.unmount();
  });

  it('retries once with the subtitle-stripped title when the first search misses', async () => {
    const target: FakeItem = { id: 'ab-42', title: 'Artemis' };
    const search = vi.fn(async (req: LibraryOpenRequest) =>
      req.title === 'Artemis' ? [target] : ([] as readonly FakeItem[]),
    );
    const open = vi.fn();

    // Index row predates the title column: only the source title is known.
    requestLibraryOpen({
      match: AUDIOBOOK_MATCH,
      title: 'Artemis: A Novel',
      authors: ['Andy Weir'],
    });

    const consumer = new MountedConsumer<FakeItem>();
    consumer.render('audiobook', { loadedItems: [], idOf: (i) => i.id, search, open });
    await flush();

    expect(search.mock.calls.map((c) => c[0].title)).toEqual(['Artemis: A Novel', 'Artemis']);
    expect(open).toHaveBeenCalledWith(target);
    consumer.unmount();
  });

  it('re-queues a request whose consumer unmounted mid-search so a remount opens it', async () => {
    let resolveSearch: ((items: readonly FakeItem[]) => void) | undefined;
    const slowSearch = vi.fn(
      () =>
        new Promise<readonly FakeItem[]>((resolve) => {
          resolveSearch = resolve;
        }),
    );
    const firstOpen = vi.fn();
    const target: FakeItem = { id: 'ab-42', title: 'Project Hail Mary' };

    requestLibraryOpen({
      match: AUDIOBOOK_MATCH,
      title: 'Project Hail Mary',
      authors: ['Andy Weir'],
    });

    const first = new MountedConsumer<FakeItem>();
    first.render('audiobook', { loadedItems: [], idOf: (i) => i.id, search: slowSearch, open: firstOpen });
    first.unmount();
    resolveSearch?.([target]);
    await flush();

    expect(firstOpen).not.toHaveBeenCalled();

    const secondOpen = vi.fn();
    const second = new MountedConsumer<FakeItem>();
    second.render('audiobook', {
      loadedItems: [target],
      idOf: (i) => i.id,
      search: vi.fn(async () => [] as readonly FakeItem[]),
      open: secondOpen,
    });

    expect(secondOpen).toHaveBeenCalledWith(target);
    second.unmount();
  });

  it('drops a pending request nobody consumed within the TTL', () => {
    vi.useFakeTimers();
    try {
      requestLibraryOpen({ match: AUDIOBOOK_MATCH, title: 'Old', authors: [] });
      vi.advanceTimersByTime(61_000);
      expect(takeLibraryOpen('audiobook')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
