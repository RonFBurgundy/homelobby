import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ConfirmDialogFooter } from '../ConfirmDialog';
import { ModalCoverContext, ModalFrame } from '../Modal';
import {
  isTopModal,
  lockScroll,
  nextFocusIndex,
  openModalCount,
  registerModal,
  restoreFocus,
  scrollLockCount,
  shouldCloseOnBackdrop,
  shouldCloseOnEscape,
} from '../modalCore';

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

describe('modal stack', () => {
  it('lets only the topmost modal react to Escape', () => {
    const a = Symbol('a');
    const b = Symbol('b');
    cleanups.push(registerModal(a), registerModal(b));
    expect(shouldCloseOnEscape('Escape', b, true)).toBe(true);
    expect(shouldCloseOnEscape('Escape', a, true)).toBe(false);
    expect(shouldCloseOnEscape('Enter', b, true)).toBe(false);
    cleanups.pop()?.();
    expect(isTopModal(a)).toBe(true);
    expect(shouldCloseOnEscape('Escape', a, true)).toBe(true);
  });

  it('ignores Escape when not dismissible or covered and unregisters cleanly', () => {
    const a = Symbol('a');
    const off = registerModal(a);
    expect(shouldCloseOnEscape('Escape', a, false)).toBe(false);
    expect(shouldCloseOnEscape('Escape', a, true, true)).toBe(false);
    off();
    expect(openModalCount()).toBe(0);
  });
});

describe('backdrop dismissal', () => {
  it('closes only when the scrim itself is the target and not covered', () => {
    const scrim = {};
    expect(shouldCloseOnBackdrop(scrim, scrim, true)).toBe(true);
    expect(shouldCloseOnBackdrop({}, scrim, true)).toBe(false);
    expect(shouldCloseOnBackdrop(scrim, scrim, false)).toBe(false);
    expect(shouldCloseOnBackdrop(scrim, scrim, true, true)).toBe(false);
  });
});

describe('scroll lock', () => {
  it('is released only after both nested modals close', () => {
    const target = { style: { overflow: 'auto' } };
    const first = lockScroll(target);
    const second = lockScroll(target);
    expect(target.style.overflow).toBe('hidden');
    first();
    expect(target.style.overflow).toBe('hidden');
    first();
    expect(scrollLockCount()).toBe(1);
    second();
    expect(target.style.overflow).toBe('auto');
    expect(scrollLockCount()).toBe(0);
  });
});

describe('focus cycle', () => {
  it('wraps forwards and backwards', () => {
    expect(nextFocusIndex(2, 3, false)).toBe(0);
    expect(nextFocusIndex(0, 3, true)).toBe(2);
    expect(nextFocusIndex(0, 3, false)).toBe(1);
    expect(nextFocusIndex(-1, 3, true)).toBe(2);
    expect(nextFocusIndex(0, 0, false)).toBe(-1);
  });
});

describe('restoreFocus', () => {
  it('restores focus with preventScroll: true and ignores null', () => {
    const focus = vi.fn();
    restoreFocus({ focus });
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(() => restoreFocus(null)).not.toThrow();
  });
});

describe('ModalFrame', () => {
  it('renders an accessible dialog, hides close when not dismissible', () => {
    const html = renderToStaticMarkup(
      <ModalFrame titleId="t" title="Hello" onClose={vi.fn()} closeLabel="Close hello">
        <p>body</p>
      </ModalFrame>,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-labelledby="t"');
    expect(html).toContain('aria-label="Close hello"');
    expect(html).toContain('bg-scrim/80');
    const locked = renderToStaticMarkup(
      <ModalFrame titleId="t" title="Hello" onClose={vi.fn()} dismissible={false}>
        <p>body</p>
      </ModalFrame>,
    );
    expect(locked).not.toContain('aria-label="Close"');
  });

  it('renders hidden, inert, aria-hidden and without a scrim when covered via ModalCoverContext', () => {
    const html = renderToStaticMarkup(
      <ModalCoverContext.Provider value={true}>
        <ModalFrame titleId="t" title="Covered" onClose={vi.fn()}>
          <p>body</p>
        </ModalFrame>
      </ModalCoverContext.Provider>,
    );
    expect(html).toContain('hidden=""');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('inert=""');
    expect(html).not.toContain('bg-scrim/80');
  });
});

describe('ConfirmDialog', () => {
  it('disables confirm while busy and uses status-error for danger', () => {
    const base = { onConfirm: vi.fn(), onCancel: vi.fn() };
    const idle = renderToStaticMarkup(<ConfirmDialogFooter {...base} />);
    expect(idle).toContain('text-status-error');
    expect(idle).toContain('Delete');
    expect(idle).not.toContain('disabled=""');
    const busy = renderToStaticMarkup(<ConfirmDialogFooter {...base} busy />);
    expect(busy.match(/disabled=""/g)?.length).toBe(2);
    expect(busy).toContain('aria-busy="true"');
  });
});
