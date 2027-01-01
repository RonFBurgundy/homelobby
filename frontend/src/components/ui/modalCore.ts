/**
 * Pure, DOM-light helpers behind `Modal`: the open-modal stack (only the topmost
 * reacts to Escape/Tab), the ref-counted body scroll lock and focus-cycle math.
 */

const stack: symbol[] = [];

/** Registers a modal as the topmost layer and returns its unregister function. */
export function registerModal(id: symbol): () => void {
  stack.push(id);
  return () => {
    const index = stack.lastIndexOf(id);
    if (index !== -1) {
      stack.splice(index, 1);
    }
  };
}

export function isTopModal(id: symbol): boolean {
  return stack[stack.length - 1] === id;
}

export function openModalCount(): number {
  return stack.length;
}

export interface ScrollLockTarget {
  readonly style: { overflow: string };
}

let lockCount = 0;
let savedOverflow = '';

/** Locks scrolling on `target`; nested locks share one ref-count. Returns the release function. */
export function lockScroll(target: ScrollLockTarget): () => void {
  if (lockCount === 0) {
    savedOverflow = target.style.overflow;
    target.style.overflow = 'hidden';
  }
  lockCount += 1;
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    lockCount -= 1;
    if (lockCount === 0) {
      target.style.overflow = savedOverflow;
    }
  };
}

export function scrollLockCount(): number {
  return lockCount;
}

export interface FocusRestorable {
  focus(options?: FocusOptions): void;
}

/** Restores focus to the trigger element without scrolling the underlying page. */
export function restoreFocus(target: FocusRestorable | null): void {
  target?.focus({ preventScroll: true });
}

/** Next focus index when Tab (or Shift+Tab) is pressed inside a trap of `count` items. */
export function nextFocusIndex(current: number, count: number, backwards: boolean): number {
  if (count <= 0) {
    return -1;
  }
  if (current < 0 || current >= count) {
    return backwards ? count - 1 : 0;
  }
  if (backwards) {
    return current === 0 ? count - 1 : current - 1;
  }
  return current === count - 1 ? 0 : current + 1;
}

/** Backdrop clicks only dismiss when the scrim itself (not the panel) was the target. */
export function shouldCloseOnBackdrop(
  target: unknown,
  currentTarget: unknown,
  dismissible: boolean,
  covered = false,
): boolean {
  return !covered && dismissible && target === currentTarget;
}

/** Whether an Escape keypress should close the modal `id`. */
export function shouldCloseOnEscape(
  key: string,
  id: symbol,
  dismissible: boolean,
  covered = false,
): boolean {
  return !covered && dismissible && key === 'Escape' && isTopModal(id);
}

export const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
