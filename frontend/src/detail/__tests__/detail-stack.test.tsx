// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Modal } from '../../components/ui';
import { resetLayersForTests } from '../../navigation/layers';
import { renderWithProviders } from '../../test/dom';
import { DetailHost, useDetailHost, type DetailHostState } from '../host';
import { createDetailRegistry } from '../registry';
import type { DetailContext, DetailRef } from '../types';

interface WindowViewProps {
  readonly refItem: DetailRef;
  readonly ctx: DetailContext;
  readonly nextRef: DetailRef;
  readonly nextLabel: string;
}

function FakeDetailWindow({ refItem, ctx, nextRef, nextLabel }: WindowViewProps): JSX.Element {
  const [tab, setTab] = useState<'overview' | 'credits'>('overview');
  const title = `${refItem.provider}:${refItem.kind}:${refItem.id}`;

  return (
    <Modal open onClose={ctx.onClose} title={title} closeLabel={`Close ${title}`}>
      <div data-testid={`window-${title}`}>
        <p data-testid={`tab-${title}`}>Active tab: {tab}</p>
        <button type="button" onClick={() => setTab((prev) => (prev === 'overview' ? 'credits' : 'overview'))}>
          Toggle tab {title}
        </button>
        <button type="button" onClick={() => ctx.openDetail(nextRef)}>
          {nextLabel}
        </button>
        <button type="button" onClick={() => ctx.openDetail(refItem)}>
          Reopen same {title}
        </button>
        <button type="button" onClick={() => ctx.onNavigate('requests')}>
          Go to requests {title}
        </button>
      </div>
    </Modal>
  );
}

function createFakeRegistry() {
  const registry = createDetailRegistry();
  registry.register({
    id: 'movie',
    canOpen: (ref) => ref.provider === 'movie',
    render: (ref, ctx) => (
      <FakeDetailWindow
        refItem={ref}
        ctx={ctx}
        nextRef={{ provider: 'person', kind: 'actor', id: `p-${ref.id}` }}
        nextLabel={`Open person for ${ref.id}`}
      />
    ),
  });
  registry.register({
    id: 'person',
    canOpen: (ref) => ref.provider === 'person',
    render: (ref, ctx) => (
      <FakeDetailWindow
        refItem={ref}
        ctx={ctx}
        nextRef={{ provider: 'movie', kind: 'title', id: `m-${ref.id}` }}
        nextLabel={`Open movie for ${ref.id}`}
      />
    ),
  });
  return registry;
}

interface HarnessProps {
  readonly onNavigate: (target: string) => void;
  readonly stateRef: { current: DetailHostState | null };
}

function StackHarness({ onNavigate, stateRef }: HarnessProps): JSX.Element {
  const [registry] = useState(createFakeRegistry);
  const host = useDetailHost();
  stateRef.current = host;

  return (
    <div>
      <button
        type="button"
        onClick={() => host.openDetail({ provider: 'movie', kind: 'title', id: '1' })}
      >
        Open first movie
      </button>
      <DetailHost
        registry={registry}
        state={host}
        csrfToken="csrf-1"
        isAdmin={false}
        onNavigate={onNavigate}
      />
    </div>
  );
}

async function browserBack(): Promise<void> {
  await act(async () => {
    const popped = new Promise<void>((resolve) => {
      window.addEventListener('popstate', () => resolve(), { once: true });
    });
    window.history.back();
    await popped;
  });
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  resetLayersForTests();
  window.history.replaceState({ hl: 'home' }, '', '#/discover');
});

afterEach(() => {
  cleanup();
  resetLayersForTests();
});

describe('detail window stack', () => {
  it('opening a second window from the first stacks it; X closes only the top and the first is visible again with its state kept', async () => {
    const stateRef: { current: DetailHostState | null } = { current: null };
    const { user } = renderWithProviders(
      <StackHarness onNavigate={vi.fn()} stateRef={stateRef} />,
    );

    await user.click(screen.getByRole('button', { name: 'Open first movie' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByTestId('tab-movie:title:1').textContent).toBe('Active tab: overview');

    // Mutate state inside the first window before stacking a second window on top.
    await user.click(screen.getByRole('button', { name: 'Toggle tab movie:title:1' }));
    expect(screen.getByTestId('tab-movie:title:1').textContent).toBe('Active tab: credits');

    const openPersonBtn = screen.getByRole('button', { name: 'Open person for 1' });
    await user.click(openPersonBtn);

    expect(stateRef.current?.stack).toHaveLength(2);
    expect(stateRef.current?.current?.ref).toEqual({
      provider: 'person',
      kind: 'actor',
      id: 'p-1',
    });

    // Only the top dialog is exposed to assistive tech; the covered root is hidden + inert + no scrim.
    const visibleDialogs = screen.getAllByRole('dialog');
    expect(visibleDialogs).toHaveLength(1);
    expect(visibleDialogs[0]?.textContent).toContain('person:actor:p-1');

    const coveredRoot = screen.getByTestId('window-movie:title:1').closest('[role="presentation"]');
    expect(coveredRoot?.hasAttribute('hidden')).toBe(true);
    expect(coveredRoot?.hasAttribute('inert')).toBe(true);
    expect(coveredRoot?.getAttribute('aria-hidden')).toBe('true');
    expect(coveredRoot?.className).not.toContain('bg-scrim/80');

    // Clicking backdrop on the covered root does nothing.
    if (coveredRoot) {
      fireEvent.click(coveredRoot);
    }
    expect(stateRef.current?.stack).toHaveLength(2);

    // Close only the top window with X; first window returns with its state and focus restored.
    await user.click(screen.getByRole('button', { name: 'Close person:actor:p-1' }));

    expect(stateRef.current?.stack).toHaveLength(1);
    const remainingDialog = screen.getByRole('dialog');
    expect(remainingDialog.textContent).toContain('movie:title:1');
    expect(screen.getByTestId('tab-movie:title:1').textContent).toBe('Active tab: credits');
    expect(remainingDialog.contains(document.activeElement)).toBe(true);
  });

  it('browser Back (window.history.back(); await popstate) closes the top window only; Back again closes the first', async () => {
    const stateRef: { current: DetailHostState | null } = { current: null };
    const { user } = renderWithProviders(
      <StackHarness onNavigate={vi.fn()} stateRef={stateRef} />,
    );

    await user.click(screen.getByRole('button', { name: 'Open first movie' }));
    await user.click(screen.getByRole('button', { name: 'Open person for 1' }));
    expect(stateRef.current?.stack).toHaveLength(2);

    await browserBack();
    expect(stateRef.current?.stack).toHaveLength(1);
    expect(screen.getByRole('dialog').textContent).toContain('movie:title:1');

    await browserBack();
    expect(stateRef.current?.stack).toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('three levels deep then X, X, X unwinds in order', async () => {
    const stateRef: { current: DetailHostState | null } = { current: null };
    const { user } = renderWithProviders(
      <StackHarness onNavigate={vi.fn()} stateRef={stateRef} />,
    );

    await user.click(screen.getByRole('button', { name: 'Open first movie' }));
    await user.click(screen.getByRole('button', { name: 'Open person for 1' }));
    await user.click(screen.getByRole('button', { name: 'Open movie for p-1' }));
    expect(stateRef.current?.stack.map((e) => `${e.ref.provider}:${e.ref.id}`)).toEqual([
      'movie:1',
      'person:p-1',
      'movie:m-p-1',
    ]);

    await user.click(screen.getByRole('button', { name: 'Close movie:title:m-p-1' }));
    await flushMicrotasks();
    expect(stateRef.current?.current?.ref).toEqual({
      provider: 'person',
      kind: 'actor',
      id: 'p-1',
    });
    expect(screen.getByRole('dialog').textContent).toContain('person:actor:p-1');

    await user.click(screen.getByRole('button', { name: 'Close person:actor:p-1' }));
    await flushMicrotasks();
    expect(stateRef.current?.current?.ref).toEqual({
      provider: 'movie',
      kind: 'title',
      id: '1',
    });
    expect(screen.getByRole('dialog').textContent).toContain('movie:title:1');

    await user.click(screen.getByRole('button', { name: 'Close movie:title:1' }));
    await flushMicrotasks();
    expect(stateRef.current?.stack).toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Escape acts on the top window only', async () => {
    const stateRef: { current: DetailHostState | null } = { current: null };
    const { user } = renderWithProviders(
      <StackHarness onNavigate={vi.fn()} stateRef={stateRef} />,
    );

    await user.click(screen.getByRole('button', { name: 'Open first movie' }));
    await user.click(screen.getByRole('button', { name: 'Open person for 1' }));
    expect(stateRef.current?.stack).toHaveLength(2);

    await user.keyboard('{Escape}');
    expect(stateRef.current?.stack).toHaveLength(1);
    expect(screen.getByRole('dialog').textContent).toContain('movie:title:1');

    await user.keyboard('{Escape}');
    expect(stateRef.current?.stack).toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opening the same title that is already on top does not stack a duplicate', async () => {
    const stateRef: { current: DetailHostState | null } = { current: null };
    const { user } = renderWithProviders(
      <StackHarness onNavigate={vi.fn()} stateRef={stateRef} />,
    );

    await user.click(screen.getByRole('button', { name: 'Open first movie' }));
    await user.click(screen.getByRole('button', { name: 'Reopen same movie:title:1' }));
    expect(stateRef.current?.stack).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Open person for 1' }));
    await user.click(screen.getByRole('button', { name: 'Reopen same person:actor:p-1' }));
    expect(stateRef.current?.stack).toHaveLength(2);
  });

  it('onNavigate from a stacked window closes all windows', async () => {
    const onNavigate = vi.fn();
    const stateRef: { current: DetailHostState | null } = { current: null };
    const { user } = renderWithProviders(
      <StackHarness onNavigate={onNavigate} stateRef={stateRef} />,
    );

    await user.click(screen.getByRole('button', { name: 'Open first movie' }));
    await user.click(screen.getByRole('button', { name: 'Open person for 1' }));
    expect(stateRef.current?.stack).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Go to requests person:actor:p-1' }));
    expect(onNavigate).toHaveBeenCalledWith('requests');
    expect(stateRef.current?.stack).toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('depth is capped at 12', async () => {
    const stateRef: { current: DetailHostState | null } = { current: null };
    renderWithProviders(<StackHarness onNavigate={vi.fn()} stateRef={stateRef} />);

    await act(async () => {
      for (let i = 1; i <= 15; i += 1) {
        stateRef.current?.openDetail({
          provider: i % 2 === 1 ? 'movie' : 'person',
          kind: i % 2 === 1 ? 'title' : 'actor',
          id: String(i),
        });
      }
    });

    expect(stateRef.current?.stack).toHaveLength(12);
    expect(stateRef.current?.stack[0]?.ref.id).toBe('4');
    expect(stateRef.current?.current?.ref.id).toBe('15');
  });

  it('replaceDetail swaps the top entry without increasing stack depth', async () => {
    const stateRef: { current: DetailHostState | null } = { current: null };
    const { user } = renderWithProviders(
      <StackHarness onNavigate={vi.fn()} stateRef={stateRef} />,
    );

    await user.click(screen.getByRole('button', { name: 'Open first movie' }));
    await user.click(screen.getByRole('button', { name: 'Open person for 1' }));
    expect(stateRef.current?.stack).toHaveLength(2);

    await act(async () => {
      stateRef.current?.replaceDetail({ provider: 'person', kind: 'actor', id: 'p-99' });
    });

    expect(stateRef.current?.stack).toHaveLength(2);
    expect(stateRef.current?.stack[0]?.ref.id).toBe('1');
    expect(stateRef.current?.current?.ref.id).toBe('p-99');
    expect(screen.getByRole('dialog').textContent).toContain('person:actor:p-99');
  });

  it('closing a covered entry pops it and everything above it, keeping lower entries open', async () => {
    const stateRef: { current: DetailHostState | null } = { current: null };
    const capturedClose = new Map<string, () => void>();
    const registry = createDetailRegistry();
    registry.register({
      id: 'movie',
      canOpen: (ref) => ref.provider === 'movie',
      render: (ref, ctx) => {
        capturedClose.set(`${ref.provider}:${ref.id}`, ctx.onClose);
        return (
          <FakeDetailWindow
            refItem={ref}
            ctx={ctx}
            nextRef={{ provider: 'person', kind: 'actor', id: `p-${ref.id}` }}
            nextLabel={`Open person for ${ref.id}`}
          />
        );
      },
    });
    registry.register({
      id: 'person',
      canOpen: (ref) => ref.provider === 'person',
      render: (ref, ctx) => {
        capturedClose.set(`${ref.provider}:${ref.id}`, ctx.onClose);
        return (
          <FakeDetailWindow
            refItem={ref}
            ctx={ctx}
            nextRef={{ provider: 'movie', kind: 'title', id: `m-${ref.id}` }}
            nextLabel={`Open movie for ${ref.id}`}
          />
        );
      },
    });

    function CustomHarness(): JSX.Element {
      const host = useDetailHost();
      stateRef.current = host;
      return (
        <div>
          <button
            type="button"
            onClick={() => host.openDetail({ provider: 'movie', kind: 'title', id: '1' })}
          >
            Open first movie
          </button>
          <DetailHost
            registry={registry}
            state={host}
            csrfToken="csrf-1"
            isAdmin={false}
            onNavigate={vi.fn()}
          />
        </div>
      );
    }

    const { user } = renderWithProviders(<CustomHarness />);
    await user.click(screen.getByRole('button', { name: 'Open first movie' }));
    await user.click(screen.getByRole('button', { name: 'Open person for 1' }));
    await user.click(screen.getByRole('button', { name: 'Open movie for p-1' }));
    expect(stateRef.current?.stack).toHaveLength(3);

    // Calling onClose on the middle covered entry (person:p-1) closes it and the top entry above it.
    await act(async () => {
      capturedClose.get('person:p-1')?.();
    });
    expect(stateRef.current?.stack.map((e) => `${e.ref.provider}:${e.ref.id}`)).toEqual(['movie:1']);
    expect(screen.getByRole('dialog').textContent).toContain('movie:title:1');
  });

  it('closeAll followed by openDetail replaces a stacked set with a fresh single window', async () => {
    const stateRef: { current: DetailHostState | null } = { current: null };
    const { user } = renderWithProviders(
      <StackHarness onNavigate={vi.fn()} stateRef={stateRef} />,
    );

    await user.click(screen.getByRole('button', { name: 'Open first movie' }));
    await user.click(screen.getByRole('button', { name: 'Open person for 1' }));
    expect(stateRef.current?.stack).toHaveLength(2);

    await act(async () => {
      stateRef.current?.closeAll();
      stateRef.current?.openDetail({ provider: 'movie', kind: 'title', id: '42' });
    });

    expect(stateRef.current?.stack).toHaveLength(1);
    expect(stateRef.current?.current?.ref).toEqual({
      provider: 'movie',
      kind: 'title',
      id: '42',
    });
    expect(screen.getByRole('dialog').textContent).toContain('movie:title:42');
  });
});
