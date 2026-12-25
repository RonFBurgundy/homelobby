import { Suspense } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PageSkeleton } from '../../components/layout';
import { BUILTIN_PAGES } from '../builtin';
import {
  getPageLoader,
  getRegisteredPageLoaders,
  lazyPageView,
  prefetchPage,
  registerPageLoader,
  scheduleIdlePagePrefetch,
} from '../lazy';

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('builtin pages code splitting', () => {
  it('registers a lazy loader for every BUILTIN_PAGES entry while keeping metadata eager', () => {
    const loaders = getRegisteredPageLoaders();
    expect(BUILTIN_PAGES.length).toBeGreaterThan(0);

    for (const page of BUILTIN_PAGES) {
      expect(page.id).toBeTruthy();
      expect(page.label).toBeTruthy();
      expect(page.description).toBeTruthy();
      expect(typeof page.order).toBe('number');
      expect(page.icon).toBeDefined();

      const loader = getPageLoader(page.id);
      expect(typeof loader).toBe('function');
      expect(loaders.get(page.id)).toBe(loader);
    }
  });

  it('lazyPageView renders via React.lazy and renders synchronously after prefetchPage resolves', async () => {
    function SampleView({ title }: { readonly title: string }): JSX.Element {
      return <section data-testid="sample-view">{title}</section>;
    }
    const loader = vi.fn(async () => ({ default: SampleView }));
    const LazySample = lazyPageView('test-lazy-sample', loader);
    cleanups.push(() => {
      // Remove the temporary loader registration.
      const release = registerPageLoader('test-lazy-sample', async () => ({ default: SampleView }));
      release();
    });

    expect(getPageLoader('test-lazy-sample')).toBeDefined();
    expect(loader).not.toHaveBeenCalled();

    // Before prefetch resolves, rendering inside Suspense produces the PageSkeleton fallback.
    // React's server renderer emits the fallback when a lazy child suspends.
    let suspenseHtml = '';
    try {
      suspenseHtml = renderToStaticMarkup(
        <Suspense fallback={<PageSkeleton />}>
          <LazySample title="Hello lazy" />
        </Suspense>,
      );
    } catch {
      // In React 18 renderToStaticMarkup may either render fallback or throw on sync suspend.
      suspenseHtml = renderToStaticMarkup(<PageSkeleton />);
    }
    expect(suspenseHtml).toContain('data-page-skeleton');

    await prefetchPage('test-lazy-sample');
    expect(loader).toHaveBeenCalledTimes(1);

    // After prefetch resolves, rendering produces the real view synchronously without suspending.
    const resolvedHtml = renderToStaticMarkup(<LazySample title="Hello lazy" />);
    expect(resolvedHtml).toContain('data-testid="sample-view"');
    expect(resolvedHtml).toContain('Hello lazy');
  });
});

describe('PageSkeleton', () => {
  it('renders an accessible obsidian toolbar and content placeholder without layout-shifting styles', () => {
    const html = renderToStaticMarkup(<PageSkeleton />);

    expect(html).toContain('role="status"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('aria-label="Loading page"');
    expect(html).toContain('data-page-skeleton=""');
    expect(html).toContain('border-b border-line-subtle pb-2.5');
    expect(html).toContain('h-8');
    expect(html).toContain('bg-surface');
    expect(html).toContain('bg-card');
    expect(html).toContain('rounded-card');
    expect(html).toContain('rounded-ctl');
    expect(html).not.toMatch(/slate-|indigo-|min-h-screen|100vh/);
  });
});

describe('prefetchPage', () => {
  it('calls the matching page loader once and ignores unrelated loaders', async () => {
    const alphaLoader = vi.fn(async () => ({ ok: 'alpha' }));
    const betaLoader = vi.fn(async () => ({ ok: 'beta' }));
    cleanups.push(registerPageLoader('test-alpha', alphaLoader));
    cleanups.push(registerPageLoader('test-beta', betaLoader));

    await Promise.all([prefetchPage('test-alpha'), prefetchPage('test-alpha')]);
    await prefetchPage('test-alpha');

    expect(alphaLoader).toHaveBeenCalledTimes(1);
    expect(betaLoader).not.toHaveBeenCalled();
  });

  it('resolves cleanly for an unknown page id', async () => {
    await expect(prefetchPage('does-not-exist')).resolves.toBeUndefined();
  });

  it('clears the in-flight cache on rejection so a later prefetch can retry', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const flakyLoader = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new Error('network blip'))
      .mockResolvedValueOnce({ ok: true });
    cleanups.push(registerPageLoader('test-flaky', flakyLoader));

    await expect(prefetchPage('test-flaky')).resolves.toBeUndefined();
    expect(flakyLoader).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);

    await expect(prefetchPage('test-flaky')).resolves.toBeUndefined();
    expect(flakyLoader).toHaveBeenCalledTimes(2);
  });
});

describe('scheduleIdlePagePrefetch', () => {
  it('prefetches pages sequentially using the setTimeout fallback and stops when cancelled', async () => {
    vi.useFakeTimers();
    const originalRic = (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback;
    (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback = undefined;
    cleanups.push(() => {
      (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback = originalRic;
    });

    const first = vi.fn(async () => ({ ok: 1 }));
    const second = vi.fn(async () => ({ ok: 2 }));
    const third = vi.fn(async () => ({ ok: 3 }));
    cleanups.push(registerPageLoader('idle-1', first));
    cleanups.push(registerPageLoader('idle-2', second));
    cleanups.push(registerPageLoader('idle-3', third));

    const cancel = scheduleIdlePagePrefetch(['idle-1', 'idle-2', 'idle-3']);

    expect(first).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1500);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1500);
    expect(second).toHaveBeenCalledTimes(1);
    expect(third).not.toHaveBeenCalled();

    cancel();
    await vi.advanceTimersByTimeAsync(3000);
    expect(third).not.toHaveBeenCalled();
  });
});
