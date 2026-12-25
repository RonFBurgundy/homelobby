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
