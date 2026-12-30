import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { BookRequestRecord } from '@homelobby/shared';
import type { RequestUiContext, UnifiedRequestItem } from '../../requests/types';

const pagedMock = vi.hoisted(() => ({ items: [] as readonly unknown[] }));

vi.mock('../../requests/usePagedSource', () => ({
  usePagedSource: () => ({
    items: pagedMock.items,
    loading: false,
    loadingMore: false,
    error: null,
    loadMoreError: null,
    hasMore: false,
    loadMore: vi.fn(),
    refresh: vi.fn(),
  }),
}));

import { booksRequestAdapter } from '../../requests/adapters/books';
import { issueTargetRefs } from '../../components/views/issues/targetRefs';

const CTX: RequestUiContext = {
  userId: 1,
  csrfToken: 'csrf',
  runCancel: async () => undefined,
};

function record(over: Partial<BookRequestRecord>): BookRequestRecord {
  return {
    id: 7,
    userId: 1,
    username: 'alice',
    kind: 'ebook',
    externalId: 'OL1W',
    title: 'Dune',
    authors: ['Frank Herbert'],
    publishYear: 1965,
    isbn: null,
    coverUrl: '/api/requests/books/cover?path=covers%2Fdune.jpg',
    status: 'pending',
    note: '',
    download: null,
    canCancel: false,
    cancelRemovesRecordOnly: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...over,
  };
}

function collectItems(records: readonly BookRequestRecord[]): readonly UnifiedRequestItem[] {
  pagedMock.items = records;
  let captured: readonly UnifiedRequestItem[] = [];
  function Probe(): null {
    captured = booksRequestAdapter.useItems(CTX).items;
    return null;
  }
  renderToStaticMarkup(<Probe />);
  return captured;
}

describe('books request adapter issue target', () => {
  it('namespaces the report id as request:<externalId> so it never collides with a library id', () => {
    const [item] = collectItems([record({ externalId: 'OL1W' })]);
    expect(item?.issueTarget?.provider).toBe('books');
    expect(item?.issueTarget?.target.kind).toBe('book');
    expect(item?.issueTarget?.target.id).toBe('request:OL1W');
    expect(item?.issueTarget?.target.posterUrl).toBe('/api/requests/books/cover?path=covers%2Fdune.jpg');
  });

  it('falls back to the request row id for audiobooks without an external id', () => {
    const [item] = collectItems([record({ id: 9, kind: 'audiobook', externalId: null })]);
    expect(item?.issueTarget?.target.kind).toBe('audiobook');
    expect(item?.issueTarget?.target.id).toBe('request:9');
  });

  it('drops a cover that is not an allowed cover route', () => {
    const [item] = collectItems([record({ coverUrl: 'https://img.example.com/c.jpg' })]);
    expect(item?.issueTarget?.target.posterUrl).toBeUndefined();
  });

  it('request-sourced report ids never resolve to a library title window', () => {
    const [book, audio] = collectItems([
      record({ externalId: 'OL1W' }),
      record({ id: 9, kind: 'audiobook', externalId: null }),
    ]);
    for (const item of [book, audio]) {
      const target = item?.issueTarget?.target;
      expect(target).toBeDefined();
      if (target === undefined) continue;
      expect(issueTargetRefs.resolve({ provider: 'books', target: { kind: target.kind, id: target.id } })).toBeNull();
    }
  });
});
