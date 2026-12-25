import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  appendUnique,
  fetchWithSignal,
  isAbortError,
  messageOf,
  usePagedCatalog,
  type UsePagedCatalogResult,
} from '../usePagedCatalog';

describe('appendUnique', () => {
  it('drops incoming items whose key is already present, keeping order', () => {
    const prev = [{ id: 'a' }, { id: 'b' }];
    const next = appendUnique(prev, [{ id: 'b' }, { id: 'c' }], (item) => item.id);
    expect(next.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(prev).toHaveLength(2);
  });
});

describe('error helpers', () => {
  it('recognises AbortError only', () => {
    expect(isAbortError(new DOMException('x', 'AbortError'))).toBe(true);
    expect(isAbortError(new Error('x'))).toBe(false);
    expect(isAbortError('AbortError')).toBe(false);
  });

  it('uses the error message, else the fallback', () => {
    expect(messageOf(new Error('boom'), 'fallback')).toBe('boom');
    expect(messageOf('boom', 'fallback')).toBe('fallback');
  });
});

describe('fetchWithSignal', () => {
  it('passes the abort signal and keeps the caller init', async () => {
    const spy = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', spy);
    try {
      const controller = new AbortController();
      await fetchWithSignal(controller.signal)('/api/x', { method: 'GET' });
      expect(spy).toHaveBeenCalledWith('/api/x', { method: 'GET', signal: controller.signal });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('usePagedCatalog initial state', () => {
  it('starts empty and unconfigured before any page has loaded', () => {
    let result: UsePagedCatalogResult<{ id: string }> | undefined;
    function Probe(): null {
      result = usePagedCatalog<{ id: string }, { items: { id: string }[]; configured: boolean }>({
        fetchPage: async () => ({ items: [], configured: true }),
        query: 'x',
        debounceMs: 300,
        getKey: (item) => item.id,
        loadError: 'e',
        loadMoreError: 'm',
      });
      return null;
    }
    renderToStaticMarkup(<Probe />);
    expect(result).toMatchObject({
      items: [],
      configured: null,
      hasMore: false,
      error: null,
      page: 0,
      debouncedQuery: '',
    });
  });
});
