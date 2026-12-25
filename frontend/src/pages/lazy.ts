import { createElement, lazy, type FunctionComponent, type ReactNode } from 'react';

export type PageModuleLoader<T extends FunctionComponent<never>> = () => Promise<{
  default: T;
}>;

type PropsOf<T> = T extends (props: infer P) => ReactNode
  ? NonNullable<P> extends object
    ? NonNullable<P>
    : Record<string, never>
  : Record<string, never>;

type GenericComponent = FunctionComponent<Record<string, unknown>>;
type AnyPageLoader = () => Promise<unknown>;

const pageLoaders = new Map<string, AnyPageLoader>();
const inflight = new Map<string, Promise<unknown>>();

/**
 * Registers a dynamic import loader for `id` and returns a component that renders
 * via `React.lazy`. Once the module has resolved (either by rendering or via
 * `prefetchPage(id)`), subsequent renders use the resolved component directly so
 * preloaded tabs switch without a Suspense fallback flash.
 */
export function lazyPageView<T extends FunctionComponent<never>>(
  id: string,
  loader: PageModuleLoader<T>,
): FunctionComponent<PropsOf<T>> {
  let resolved: GenericComponent | null = null;
  let pending: Promise<{ default: GenericComponent }> | null = null;

  const loadOnce = (): Promise<{ default: GenericComponent }> => {
    if (resolved !== null) {
      return Promise.resolve({ default: resolved });
    }
    if (pending === null) {
      pending = loader().then(
        (mod) => {
          const component = mod.default as unknown as GenericComponent;
          resolved = component;
          return { default: component };
        },
        (err: unknown) => {
          pending = null;
          throw err;
        },
      );
    }
    return pending;
  };

  pageLoaders.set(id, loadOnce);
  const LazyComponent = lazy(loadOnce);

  function LazyPageView(props: PropsOf<T>): JSX.Element {
    const recordProps = props as unknown as Record<string, unknown>;
    if (resolved !== null) {
      return createElement(resolved, recordProps);
    }
    return createElement(LazyComponent, recordProps);
  }
  LazyPageView.displayName = `LazyPage(${id})`;

  return LazyPageView;
}

/** Registers a loader directly (used by tests or custom pages). Returns an unregister function. */
export function registerPageLoader(id: string, loader: AnyPageLoader): () => void {
  pageLoaders.set(id, loader);
  inflight.delete(id);
  return () => {
    if (pageLoaders.get(id) === loader) {
      pageLoaders.delete(id);
    }
    inflight.delete(id);
  };
}

/** Returns the registered loader for a page id, if any. */
export function getPageLoader(id: string): AnyPageLoader | undefined {
  return pageLoaders.get(id);
}

/** Read-only view of all registered page loaders, keyed by page id. */
export function getRegisteredPageLoaders(): ReadonlyMap<string, AnyPageLoader> {
  return pageLoaders;
}

/**
 * Triggers the dynamic import for `id` at most once (unless a previous attempt failed).
 * Safe to call repeatedly from pointerenter, focus, and idle prefetching.
 */
export function prefetchPage(id: string): Promise<void> {
  const loader = pageLoaders.get(id);
  if (!loader) return Promise.resolve();
  let promise = inflight.get(id);
  if (!promise) {
    promise = Promise.resolve()
      .then(() => loader())
      .catch((err: unknown) => {
        inflight.delete(id);
        console.warn(`[prefetch] Could not preload page "${id}":`, err);
      });
    inflight.set(id, promise);
  }
  return promise.then(() => undefined);
}

/**
 * Schedules sequential prefetching of `ids` when the browser is idle (using
 * `requestIdleCallback` with a 1500 ms `setTimeout` fallback). Returns a cancel function.
 */
export function scheduleIdlePagePrefetch(ids: ReadonlyArray<string>): () => void {
  if (ids.length === 0) return () => undefined;

  let cancelled = false;
  let cancelHandle: (() => void) | null = null;

  const scheduleNext = (task: () => void): (() => void) => {
    const win = globalThis as typeof globalThis & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const handle = win.requestIdleCallback(task, { timeout: 3000 });
      return () => {
        win.cancelIdleCallback?.(handle);
      };
    }
    const handle = globalThis.setTimeout(task, 1500);
    return () => {
      globalThis.clearTimeout(handle);
    };
  };

  let index = 0;
  const runNext = (): void => {
    if (cancelled || index >= ids.length) return;
    const id = ids[index];
    index += 1;
    if (id === undefined) return;
    void prefetchPage(id).finally(() => {
      if (!cancelled && index < ids.length) {
        cancelHandle = scheduleNext(runNext);
      }
    });
  };

  cancelHandle = scheduleNext(runNext);

  return () => {
    cancelled = true;
    cancelHandle?.();
    cancelHandle = null;
  };
}
