import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

export type FocusMode = 'hover' | 'scroll';

export interface UseFocusedRowOptions {
  readonly scrollContainerRef?: RefObject<HTMLElement | null>;
}

export interface UseFocusedRowResult {
  readonly focusedKey: string | null;
  readonly setFocusedKey: (key: string | null) => void;
  readonly mode: FocusMode;
  readonly registerRowRef: (key: string, el: HTMLElement | null) => void;
}

function detectFocusMode(): FocusMode {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'hover';
  }
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches ? 'hover' : 'scroll';
}

function findScrollParent(el: HTMLElement | null): HTMLElement | null {
  let current = el?.parentElement ?? null;
  while (current) {
    const style = window.getComputedStyle(current);
    const overflowY = style.overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll') {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

export function useFocusedRow(
  rowKeys: readonly string[],
  options?: UseFocusedRowOptions,
): UseFocusedRowResult {
  const [mode, setMode] = useState<FocusMode>(detectFocusMode);
  const [focusedKey, setFocusedKey] = useState<string | null>(() => rowKeys[0] ?? null);

  const rowRefs = useRef<Map<string, HTMLElement>>(new Map());
  const cleanupMap = useRef<Map<string, () => void>>(new Map());
  const rafRef = useRef<number | null>(null);

  const rowKeysRef = useRef<readonly string[]>(rowKeys);
  rowKeysRef.current = rowKeys;
  const rowKeysSignature = rowKeys.join('\0');

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia('(hover: hover) and (pointer: fine)');
    const handleChange = (): void => {
      const nextMode: FocusMode = mql.matches ? 'hover' : 'scroll';
      setMode(nextMode);
      if (nextMode === 'scroll') {
        setFocusedKey((prev) => prev ?? rowKeysRef.current[0] ?? null);
      }
    };
    handleChange();
    mql.addEventListener('change', handleChange);
    return () => {
      mql.removeEventListener('change', handleChange);
    };
  }, []);

  const computeScrollFocus = useCallback((): void => {
    const keys = rowKeysRef.current;
    if (keys.length === 0) {
      setFocusedKey(null);
      return;
    }

    const firstEl = keys.map((k) => rowRefs.current.get(k)).find((el): el is HTMLElement => Boolean(el));
    const container = options?.scrollContainerRef?.current ?? findScrollParent(firstEl ?? null);

    if (container) {
      const { scrollTop, clientHeight, scrollHeight } = container;
      if (scrollTop <= 16) {
        setFocusedKey(keys[0] ?? null);
        return;
      }
      if (scrollTop + clientHeight >= scrollHeight - 16) {
        setFocusedKey(keys[keys.length - 1] ?? null);
        return;
      }
    }

    const containerRect = container
      ? container.getBoundingClientRect()
      : { top: 0, bottom: window.innerHeight };
    const centerY = (containerRect.top + containerRect.bottom) / 2;

    let bestKey: string | null = null;
    let bestDist = Number.POSITIVE_INFINITY;

    for (const key of keys) {
      const el = rowRefs.current.get(key);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      const rowCenter = (rect.top + rect.bottom) / 2;
      const dist = Math.abs(rowCenter - centerY);
      if (dist < bestDist) {
        bestDist = dist;
        bestKey = key;
      }
    }

    if (bestKey !== null) {
      setFocusedKey(bestKey);
    }
  }, [options?.scrollContainerRef]);

  const scheduleScrollFocus = useCallback((): void => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
    }
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      computeScrollFocus();
    });
  }, [computeScrollFocus]);

  useEffect(() => {
    const keys = rowKeysRef.current;
    if (keys.length === 0) {
      setFocusedKey(null);
      return;
    }
    setFocusedKey((prev) => {
      if (prev && keys.includes(prev)) {
        return prev;
      }
      return keys[0] ?? null;
    });
  }, [rowKeysSignature]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const keys = rowKeysRef.current;
    const firstEl = keys.map((k) => rowRefs.current.get(k)).find((el): el is HTMLElement => Boolean(el));
    const container = options?.scrollContainerRef?.current ?? findScrollParent(firstEl ?? null);
    const scrollTarget: HTMLElement | Window = container ?? window;

    scrollTarget.addEventListener('scroll', scheduleScrollFocus, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        scheduleScrollFocus();
      });
      if (container) {
        resizeObserver.observe(container);
      }
      for (const el of rowRefs.current.values()) {
        resizeObserver.observe(el);
      }
    }

    scheduleScrollFocus();

    return () => {
      scrollTarget.removeEventListener('scroll', scheduleScrollFocus);
      resizeObserver?.disconnect();
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [rowKeysSignature, options?.scrollContainerRef, scheduleScrollFocus]);

  const registerRowRef = useCallback((key: string, el: HTMLElement | null): void => {
    const prevCleanup = cleanupMap.current.get(key);
    if (prevCleanup) {
      prevCleanup();
      cleanupMap.current.delete(key);
    }

    if (!el) {
      rowRefs.current.delete(key);
      return;
    }

    rowRefs.current.set(key, el);

    const onPointerEnter = (): void => {
      setFocusedKey(key);
    };
    const onFocusIn = (): void => {
      setFocusedKey(key);
    };
    const onClick = (): void => {
      setFocusedKey(key);
    };
    const onHorizontalScroll = (): void => {
      setFocusedKey(key);
    };

    el.addEventListener('pointerenter', onPointerEnter);
    el.addEventListener('focusin', onFocusIn);
    el.addEventListener('click', onClick);
    el.addEventListener('scroll', onHorizontalScroll, { capture: true, passive: true });

    cleanupMap.current.set(key, () => {
      el.removeEventListener('pointerenter', onPointerEnter);
      el.removeEventListener('focusin', onFocusIn);
      el.removeEventListener('click', onClick);
      el.removeEventListener('scroll', onHorizontalScroll, { capture: true });
    });
  }, []);

  useEffect(() => {
    const map = cleanupMap.current;
    return () => {
      for (const cleanup of map.values()) {
        cleanup();
      }
      map.clear();
    };
  }, []);

  const resolvedKey = focusedKey && rowKeys.includes(focusedKey) ? focusedKey : (rowKeys[0] ?? null);

  return {
    focusedKey: resolvedKey,
    setFocusedKey,
    mode,
    registerRowRef,
  };
}
