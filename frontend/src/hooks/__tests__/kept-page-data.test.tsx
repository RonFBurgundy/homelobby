import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { BookItem, GuidesConfigResponse, UserStatsResponse } from '@homelobby/shared';
import { useBooks, type BooksSnapshot, type UseBooksResult } from '../useBooks';
import { reusableBooksList, usableBooksSnapshot } from '../useBooks';
import { useGuidesConfig, type UseGuidesConfigResult } from '../useGuidesConfig';
import { useStats, type UseStatsResult } from '../useStats';
import { useUpgrades, type UpgradesSnapshot, type UseUpgradesResult } from '../useUpgrades';
import { createPageMemory } from '../../pages/memory';
import { createUserPageState } from '../../pages/pageState';

const BOOK: BookItem = {
  id: 7,
  title: 'Kept',
  authors: ['A'],
  summary: '',
  published: null,
  categories: [],
  hasCover: false,
  formats: [],
};

function snapshot(overrides: Partial<BooksSnapshot> = {}): BooksSnapshot {
  return {
    featureKey: 'books,ereader_delivery',
    mode: 'hot',
    query: 'dune',
    listMode: 'hot',
    listQuery: 'dune',
    configured: true,
    books: [BOOK],
    hasMore: true,
    nextOffset: 20,
    bookmarks: [],
    downloads: [],
    smtpConfigured: true,
    ereaderDevices: [],
    ...overrides,
  };
}

function probe<T>(run: () => T): T {
  let captured: T | null = null;
  function Probe(): null {
    captured = run();
    return null;
  }
  renderToStaticMarkup(<Probe />);
  return captured as unknown as T;
}

describe('books keep their data', () => {
  const options = { featureKey: 'books,ereader_delivery', initialMode: 'hot' as const, initialQuery: 'dune' };

  it('shows the kept list, paging and settings on the first render, with no loading state', () => {
    const state: UseBooksResult = probe(() => useBooks(true, 'csrf', 1, { ...options, initial: snapshot() }));
    expect(state.books).toEqual([BOOK]);
    expect(state.hasMore).toBe(true);
    expect(state.configured).toBe(true);
    expect(state.smtpConfigured).toBe(true);
    expect(state.mode).toBe('hot');
    expect(state.query).toBe('dune');
    expect(state.loading).toBe(false);
  });

  it('starts empty without kept data', () => {
    const state = probe(() => useBooks(true, 'csrf', 1, options));
    expect(state.books).toEqual([]);
    expect(state.configured).toBeNull();
  });

  it('does not reuse a list for a different feature set', () => {
    const state = probe(() =>
      useBooks(true, 'csrf', 1, { ...options, featureKey: 'books', initial: snapshot() }),
    );
    expect(state.books).toEqual([]);
    expect(state.smtpConfigured).toBe(false);
    expect(state.mode).toBe('hot');
    expect(usableBooksSnapshot(snapshot(), 'books')).toBeUndefined();
    expect(usableBooksSnapshot(snapshot(), 'books,ereader_delivery')).toBeDefined();
  });

  it('does not reuse a list fetched for another mode or query', () => {
    expect(reusableBooksList(snapshot(), 'hot', 'dune')).toEqual([BOOK]);
    expect(reusableBooksList(snapshot(), 'hot', ' dune ')).toEqual([BOOK]);
    expect(reusableBooksList(snapshot(), 'new', 'dune')).toBeUndefined();
    expect(reusableBooksList(snapshot(), 'hot', 'emma')).toBeUndefined();
    expect(reusableBooksList(undefined, 'hot', 'dune')).toBeUndefined();
    const stale = snapshot({ listMode: 'new', listQuery: '' });
    const state = probe(() => useBooks(true, 'csrf', 1, { ...options, initial: stale }));
    expect(state.books).toEqual([]);
    expect(state.mode).toBe('hot');
  });
});

describe('stats, guides and upgrades keep their data', () => {
  const STATS: UserStatsResponse = { configured: false, reason: 'kept' };
  const GUIDES: GuidesConfigResponse = { senderEmail: 'a@b.c', ereaderSendingEnabled: true, maxAttachmentMb: 20, authenticatorRecommended: true };

  it('stats show kept data at once and are not loading', () => {
    const state: UseStatsResult = probe(() => useStats(true, 1, { initial: STATS }));
    expect(state.stats).toBe(STATS);
    expect(state.loading).toBe(false);
    expect(probe(() => useStats(true, 1)).loading).toBe(true);
  });

  it('guides show the kept config on the first render', () => {
    const state: UseGuidesConfigResult = probe(() => useGuidesConfig(true, { initial: GUIDES }));
    expect(state.config).toBe(GUIDES);
    expect(probe(() => useGuidesConfig(true)).config).toBeNull();
  });

  it('upgrades restore public and admin lists', () => {
    const kept: UpgradesSnapshot = {
      goals: [],
      donationLinks: [],
      adminGoals: [{ id: 1 } as unknown as UpgradesSnapshot['adminGoals'][number]],
      adminDonationLinks: [],
    };
    const state: UseUpgradesResult = probe(() => useUpgrades(true, true, 'csrf', 1, { initial: kept }));
    expect(state.adminGoals).toHaveLength(1);
  });
});

describe('page memory and users', () => {
  it('reads back exactly what the typed slot wrote', () => {
    const memory = createPageMemory<{ n: number }>('test-slot');
    const { store } = createUserPageState(1);
    expect(memory.read(store)).toBeUndefined();
    memory.write(store, { n: 2 });
    expect(memory.read(store)).toEqual({ n: 2 });
  });

  it("never hands one user's data to another", () => {
    const memory = createPageMemory<string>('test-user-slot');
    const state = createUserPageState(1);
    memory.write(state.store, 'alice data');
    state.setUser(1);
    expect(memory.read(state.store)).toBe('alice data');
    state.setUser(2);
    expect(memory.read(state.store)).toBeUndefined();
    state.setUser(1);
    expect(memory.read(state.store)).toBeUndefined();
    state.setUser(null);
    memory.write(state.store, 'x');
    state.setUser(3);
    expect(memory.read(state.store)).toBeUndefined();
  });
});
