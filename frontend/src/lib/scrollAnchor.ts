export interface ScrollAnchorNode {
  getBoundingClientRect(): { readonly top: number };
  readonly parentElement: ScrollAnchorNode | null;
  scrollTop?: number;
  readonly scrollHeight?: number;
  readonly clientHeight?: number;
  readonly style?: { readonly overflowY?: string };
}

function getOverflowY(node: ScrollAnchorNode): string {
  if (typeof Element !== 'undefined' && node instanceof Element && typeof getComputedStyle === 'function') {
    return getComputedStyle(node).overflowY;
  }
  return node.style?.overflowY ?? '';
}

function isScrollableAncestor(node: ScrollAnchorNode): node is ScrollAnchorNode & { scrollTop: number } {
  if (typeof node.scrollTop !== 'number') return false;
  const overflowY = getOverflowY(node);
  if (overflowY !== 'auto' && overflowY !== 'scroll') return false;
  if (typeof node.scrollHeight === 'number' && typeof node.clientHeight === 'number') {
    return node.scrollHeight > node.clientHeight;
  }
  return true;
}

export function findScrollableAncestor(
  el: ScrollAnchorNode,
): (ScrollAnchorNode & { scrollTop: number }) | null {
  let current = el.parentElement;
  while (current !== null) {
    if (isScrollableAncestor(current)) {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

/**
 * Keeps `el` at the same viewport vertical offset across `mutate()` by adjusting
 * the nearest scrollable ancestor's `scrollTop` (or falling back to `window.scrollBy`).
 */
export function keepInView(el: ScrollAnchorNode | null, mutate: () => void): void {
  if (!el) {
    mutate();
    return;
  }
  const beforeTop = el.getBoundingClientRect().top;
  mutate();

  const adjust = (): void => {
    const afterTop = el.getBoundingClientRect().top;
    const delta = afterTop - beforeTop;
    if (delta === 0) return;
    const scroller = findScrollableAncestor(el);
    if (scroller) {
      scroller.scrollTop += delta;
    } else if (typeof window !== 'undefined' && typeof window.scrollBy === 'function') {
      window.scrollBy(0, delta);
    }
  };

  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(adjust);
  } else {
    adjust();
  }
}

export interface RevealElementNode extends ScrollAnchorNode {
  getBoundingClientRect(): { readonly top: number; readonly bottom: number };
  scrollBy?(options: ScrollToOptions): void;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Scrolls `targetEl`'s nearest scrollable ancestor down just enough to reveal `targetEl`'s
 * bottom edge, without scrolling `anchorEl` above the top of the scroll container.
 */
export function revealElementInView(
  targetEl: RevealElementNode | null,
  anchorEl: RevealElementNode | null = null,
  paddingPx = 12,
): void {
  if (!targetEl) {
    return;
  }
  const scroller = findScrollableAncestor(targetEl) as
    | (RevealElementNode & { scrollTop: number })
    | null;
  if (!scroller) {
    return;
  }

  const scrollerRect = scroller.getBoundingClientRect();
  const targetRect = targetEl.getBoundingClientRect();
  const neededDelta = targetRect.bottom - scrollerRect.bottom + paddingPx;
  if (neededDelta <= 0) {
    return;
  }

  let scrollDelta = neededDelta;
  if (anchorEl) {
    const anchorRect = anchorEl.getBoundingClientRect();
    const maxSafeDelta = Math.max(0, anchorRect.top - scrollerRect.top - 8);
    scrollDelta = Math.min(neededDelta, maxSafeDelta);
  }
  if (scrollDelta <= 0) {
    return;
  }

  const instant = prefersReducedMotion();
  if (!instant && typeof scroller.scrollBy === 'function') {
    scroller.scrollBy({ top: scrollDelta, behavior: 'smooth' });
  } else {
    scroller.scrollTop += scrollDelta;
  }
}
