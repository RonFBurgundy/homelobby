import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

export interface UseInViewOnceOptions {
  readonly rootMargin?: string;
  readonly disabled?: boolean;
}

const DEFAULT_ROOT_MARGIN = '600px 0px';

interface ObserverBucket {
  readonly observer: IntersectionObserver;
  readonly callbacks: Map<Element, () => void>;
}

const elementBuckets = new WeakMap<Element, Map<string, ObserverBucket>>();
const viewportBuckets = new Map<string, ObserverBucket>();

function getMarginMap(root: Element | null): Map<string, ObserverBucket> {
  if (root === null) return viewportBuckets;
  let map = elementBuckets.get(root);
  if (!map) {
    map = new Map<string, ObserverBucket>();
    elementBuckets.set(root, map);
  }
  return map;
}

function getOrCreateBucket(root: Element | null, rootMargin: string): ObserverBucket {
  const map = getMarginMap(root);
  const existing = map.get(rootMargin);
  if (existing) return existing;

  const callbacks = new Map<Element, () => void>();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting || entry.intersectionRatio > 0) {
          const cb = callbacks.get(entry.target);
          if (cb) {
            callbacks.delete(entry.target);
            observer.unobserve(entry.target);
            cb();
          }
        }
      }
      if (callbacks.size === 0) {
        observer.disconnect();
        map.delete(rootMargin);
      }
    },
    { root, rootMargin },
  );

  const bucket: ObserverBucket = { observer, callbacks };
  map.set(rootMargin, bucket);
  return bucket;
}

function findScrollableAncestor(el: Element): Element | null {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return null;
  }
  let parent = el.parentElement;
  while (parent) {
    const overflowY = window.getComputedStyle(parent).overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') {
      return parent;
    }
    parent = parent.parentElement;
  }
  return null;
}

/**
 * Observes when an element enters its nearest scrollable ancestor (plus rootMargin)
 * using a single shared IntersectionObserver per (root, rootMargin) pair.
 * Returns true immediately when disabled or when IntersectionObserver is unavailable.
 */
export function useInViewOnce<T extends Element>(
  options: UseInViewOnceOptions = {},
): [RefObject<T>, boolean] {
  const { rootMargin = DEFAULT_ROOT_MARGIN, disabled = false } = options;
  const ref = useRef<T>(null);
  const ioAvailable = typeof IntersectionObserver !== 'undefined';
  const [inView, setInView] = useState<boolean>(() => disabled || !ioAvailable);

  useEffect(() => {
    if (disabled || !ioAvailable) {
      setInView(true);
      return;
    }
    if (inView) return;

    const el = ref.current;
    if (!el) return;

    const root = findScrollableAncestor(el);
    const bucket = getOrCreateBucket(root, rootMargin);
    bucket.callbacks.set(el, () => setInView(true));
    bucket.observer.observe(el);

    return () => {
      bucket.callbacks.delete(el);
      bucket.observer.unobserve(el);
      if (bucket.callbacks.size === 0) {
        bucket.observer.disconnect();
        getMarginMap(root).delete(rootMargin);
      }
    };
  }, [disabled, ioAvailable, inView, rootMargin]);

  return [ref, disabled || !ioAvailable || inView];
}
