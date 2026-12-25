import { describe, expect, it, vi } from 'vitest';
import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ToastProvider, ToastStack, toastReducer, type ToastItem } from '../Toast';

function findButtonByText(node: ReactNode, label: string): ReactElement<{ onClick?: () => void }> | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButtonByText(child, label);
      if (found) return found;
    }
    return null;
  }
  if ('type' in node && 'props' in node) {
    const el = node as ReactElement<{ children?: ReactNode; onClick?: () => void }>;
    if (el.type === 'button' && el.props.children === label) {
      return el;
    }
    return findButtonByText(el.props.children, label);
  }
  return null;
}

describe('toastReducer', () => {
  it('appends new items in order (newest last)', () => {
    const first: ToastItem = { id: '1', tone: 'success', message: 'Saved' };
    const second: ToastItem = { id: '2', tone: 'info', message: 'Updated' };

    let state = toastReducer([], { type: 'add', item: first });
    state = toastReducer(state, { type: 'add', item: second });

    expect(state).toEqual([first, second]);
  });

  it('preserves optional action button metadata on toast items', () => {
    const onUndo = vi.fn();
    const item: ToastItem = {
      id: '1',
      tone: 'success',
      message: 'Hidden Indie Rock',
      action: { label: 'Undo', onClick: onUndo },
    };

    const state = toastReducer([], { type: 'add', item });

    expect(state).toHaveLength(1);
    expect(state[0]?.action?.label).toBe('Undo');
    expect(state[0]?.action?.onClick).toBe(onUndo);
  });

  it('caps visible toasts at 3 and drops the oldest when a fourth arrives', () => {
    const items: ToastItem[] = [
      { id: '1', tone: 'success', message: 'One' },
      { id: '2', tone: 'info', message: 'Two' },
      { id: '3', tone: 'error', message: 'Three' },
      { id: '4', tone: 'success', message: 'Four' },
    ];

    const state = items.reduce<readonly ToastItem[]>(
      (acc, item) => toastReducer(acc, { type: 'add', item }),
      [],
    );

    expect(state).toHaveLength(3);
    expect(state.map((t) => t.id)).toEqual(['2', '3', '4']);
  });

  it('dismisses a toast by id without disturbing remaining items', () => {
    const initial: readonly ToastItem[] = [
      { id: '1', tone: 'success', message: 'One' },
      { id: '2', tone: 'error', message: 'Two' },
      { id: '3', tone: 'info', message: 'Three' },
    ];

    const next = toastReducer(initial, { type: 'dismiss', id: '2' });

    expect(next.map((t) => t.id)).toEqual(['1', '3']);
    expect(toastReducer(next, { type: 'dismiss', id: 'missing' })).toEqual(next);
  });
});

describe('ToastProvider', () => {
  it('renders an always-mounted polite live region with no items initially and zero layout shift', () => {
    const html = renderToStaticMarkup(
      <ToastProvider>
        <main>App content</main>
      </ToastProvider>,
    );

    expect(html).toContain('<main>App content</main>');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('fixed');
    expect(html).toContain('top-16');
    expect(html).toContain('sm:right-4');
    expect(html).not.toContain('bottom-3');
    expect(html).not.toContain('sm:bottom-4');
    expect(html).toContain('pointer-events-none');
    expect(html).not.toContain('aria-label="Dismiss"');
    expect(html).not.toContain('role="alert"');
  });
});

describe('ToastStack action button', () => {
  it('renders a tape-deck action button that runs the callback and dismisses the toast', () => {
    const onUndo = vi.fn();
    const onDismiss = vi.fn();
    const items: readonly ToastItem[] = [
      {
        id: 'toast-1',
        tone: 'success',
        message: 'Not for me: Beck',
        action: { label: 'Undo', onClick: onUndo },
      },
    ];

    const html = renderToStaticMarkup(<ToastStack items={items} onDismiss={onDismiss} />);
    expect(html).toContain('Not for me: Beck');
    expect(html).toContain('tape-deck-btn');
    expect(html).toContain('>Undo</button>');

    const tree = ToastStack({ items, onDismiss });
    const undoBtn = findButtonByText(tree, 'Undo');
    expect(undoBtn).not.toBeNull();
    undoBtn?.props.onClick?.();
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledWith('toast-1');
  });

  it('omits the action button when no action option is supplied', () => {
    const html = renderToStaticMarkup(
      <ToastStack
        items={[{ id: 'toast-2', tone: 'error', message: 'Failed to save' }]}
        onDismiss={vi.fn()}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Failed to save');
    expect(html).not.toContain('>Undo</button>');
  });
});
