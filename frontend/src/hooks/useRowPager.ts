import { useCallback, useEffect, useState, type RefObject } from 'react';

export type PagerDirection = 'left' | 'right';

export interface UseRowPagerResult {
  readonly canLeft: boolean;
  readonly canRight: boolean;
  readonly overflows: boolean;
  readonly page: (direction: PagerDirection) => void;
  readonly updateState: () => void;
}

export function useRowPager(
  trackRef: RefObject<HTMLElement | null>,
  onNearEnd?: () => void,
): UseRowPagerResult {
  const [canLeft, setCanLeft] = useState<boolean>(false);
  const [canRight, setCanRight] = useState<boolean>(false);
  const [overflows, setOverflows] = useState<boolean>(false);

  const updateState = useCallback((): void => {
    const el = trackRef.current;
    if (!el) {
      setCanLeft(false);
      setCanRight(false);
      setOverflows(false);
      return;
    }

    const { scrollLeft, scrollWidth, clientWidth } = el;
    const hasOverflow = scrollWidth - clientWidth > 4;
    setOverflows(hasOverflow);
    setCanLeft(scrollLeft > 4);
    setCanRight(scrollLeft + clientWidth < scrollWidth - 4);

    if (onNearEnd && hasOverflow && scrollLeft + clientWidth >= scrollWidth - clientWidth * 0.5) {
      onNearEnd();
    }
  }, [trackRef, onNearEnd]);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) {
      return;
    }

    updateState();

    const handleScroll = (): void => {
      updateState();
    };

    el.addEventListener('scroll', handleScroll, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        updateState();
      });
      resizeObserver.observe(el);
    }

    return () => {
      el.removeEventListener('scroll', handleScroll);
      resizeObserver?.disconnect();
    };
  }, [trackRef, updateState]);

  const page = useCallback(
    (direction: PagerDirection): void => {
      const el = trackRef.current;
      if (!el) {
        return;
      }
      const delta = direction === 'left' ? -el.clientWidth : el.clientWidth;
      el.scrollBy({ left: delta, behavior: 'smooth' });
    },
    [trackRef],
  );

  return {
    canLeft,
    canRight,
    overflows,
    page,
    updateState,
  };
}
