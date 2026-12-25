import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  effectRan: false,
  cleanup: undefined as (() => void) | undefined,
  callbackSlots: [] as Array<{ fn: unknown; deps: readonly unknown[] }>,
  callbackCursor: 0,
}));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useState: <T,>(initial: T): [T, (v: T) => void] => {
      const i = h.cursor++;
      if (!(i in h.slots)) h.slots[i] = initial;
      return [h.slots[i] as T, (v: T) => void (h.slots[i] = v)];
    },
    useRef: <T,>(initial: T): { current: T } => {
      const i = h.cursor++;
      if (!(i in h.slots)) h.slots[i] = { current: initial };
      return h.slots[i] as { current: T };
    },
    useCallback: <T extends (...args: never[]) => unknown>(fn: T, deps: readonly unknown[]): T => {
      const i = h.callbackCursor++;
      const prev = h.callbackSlots[i];
      if (!prev || prev.deps.some((d, n) => !Object.is(d, deps[n]))) {
        h.callbackSlots[i] = { fn, deps };
      }
      return h.callbackSlots[i]!.fn as T;
    },
    useEffect: (fn: () => void | (() => void)) => {
      if (!h.effectRan) {
        h.effectRan = true;
        const c = fn();
        if (typeof c === 'function') h.cleanup = c;
      }
    },
  };
});

import { useAsyncAction, type UseAsyncActionResult } from '../useAsyncAction';

function renderUseAsyncAction<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
): UseAsyncActionResult<A, R> {
  h.cursor = 0;
  h.callbackCursor = 0;
  return useAsyncAction(fn);
}

describe('useAsyncAction', () => {
  beforeEach(() => {
    h.slots = [];
    h.cursor = 0;
    h.effectRan = false;
    h.cleanup = undefined;
    h.callbackSlots = [];
    h.callbackCursor = 0;
  });

  afterEach(() => {
    h.cleanup?.();
  });

  it('tracks busy state and returns resolved value on success', async () => {
    let resolveFn!: (val: string) => void;
    const action = vi.fn(
      (prefix: string) =>
        new Promise<string>((resolve) => {
          resolveFn = (v) => resolve(`${prefix}:${v}`);
        }),
    );

    const initial = renderUseAsyncAction(action);
    expect(initial.busy).toBe(false);
    expect(initial.error).toBeNull();

    const promise = initial.run('ok');
    expect(renderUseAsyncAction(action).busy).toBe(true);

    resolveFn('done');
    const returned = await promise;

    const settled = renderUseAsyncAction(action);
    expect(returned).toBe('ok:done');
    expect(settled.busy).toBe(false);
    expect(settled.error).toBeNull();
  });

  it('captures Error message and clears on reset or subsequent run', async () => {
    const action = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('Network down'))
      .mockRejectedValueOnce('non-error' as unknown as Error)
      .mockResolvedValueOnce(undefined);

    const hook = renderUseAsyncAction(action);

    const out = await hook.run();
    expect(out).toBeUndefined();
    expect(renderUseAsyncAction(action).busy).toBe(false);
    expect(renderUseAsyncAction(action).error).toBe('Network down');

    hook.reset();
    expect(renderUseAsyncAction(action).error).toBeNull();

    await hook.run();
    expect(renderUseAsyncAction(action).error).toBe('Something went wrong.');

    await hook.run();
    expect(renderUseAsyncAction(action).error).toBeNull();
  });

  it('does not update state after unmount', async () => {
    let rejectFn!: (err: unknown) => void;
    const action = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectFn = reject;
        }),
    );

    const hook = renderUseAsyncAction(action);
    const promise = hook.run();
    expect(renderUseAsyncAction(action).busy).toBe(true);

    // Simulate unmount
    h.cleanup?.();

    rejectFn(new Error('late failure'));
    const out = await promise;
    expect(out).toBeUndefined();

    // State must remain unchanged after unmount (no error set, busy still true from before unmount)
    const afterUnmount = renderUseAsyncAction(action);
    expect(afterUnmount.error).toBeNull();
    expect(afterUnmount.busy).toBe(true);
  });
});
