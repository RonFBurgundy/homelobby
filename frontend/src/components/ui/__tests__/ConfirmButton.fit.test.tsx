// @vitest-environment happy-dom
import { act, fireEvent, screen, within } from '@testing-library/react';
import { Trash2 } from 'lucide-react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/dom';
import { ConfirmButton } from '../ConfirmButton';

describe('ConfirmButton label fit ("Sure?")', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('iconOnly shows "Sure?" text on first tap, keeps aria-label "Are you sure?", and runs onConfirm once on second tap', async () => {
    const onConfirm = vi.fn();
    const { user } = renderWithProviders(
      <ConfirmButton iconOnly ariaLabel="Cancel request" onConfirm={onConfirm}>
        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
      </ConfirmButton>,
    );

    const btn = screen.getByRole('button', { name: 'Cancel request' });
    await user.click(btn);

    expect(onConfirm).not.toHaveBeenCalled();
    expect(btn.getAttribute('data-armed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Are you sure?' })).toBe(btn);
    expect(btn.getAttribute('title')).toBe('Are you sure?');
    expect(within(btn).getByText('Sure?')).toBeTruthy();

    const live = document.querySelector('[aria-live="polite"]');
    expect(live?.textContent).toBe('Are you sure?');

    await user.click(btn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(btn.getAttribute('data-armed')).toBeNull();
  });

  it('narrow centered text button falls back to "Sure?" when confirmLabel overflows, and wide button keeps "Are you sure?"', async () => {
    const clientWidthSpy = vi
      .spyOn(HTMLButtonElement.prototype, 'clientWidth', 'get')
      .mockReturnValue(64);
    const scrollWidthSpy = vi
      .spyOn(HTMLSpanElement.prototype, 'scrollWidth', 'get')
      .mockReturnValue(110);

    const onConfirm = vi.fn();
    const { user, rerender } = renderWithProviders(
      <ConfirmButton ariaLabel="Cancel pending" onConfirm={onConfirm}>
        Cancel
      </ConfirmButton>,
    );

    const btn = screen.getByRole('button', { name: 'Cancel pending' });
    await user.click(btn);

    expect(onConfirm).not.toHaveBeenCalled();
    expect(within(btn).getByText('Sure?')).toBeTruthy();
    expect(within(btn).queryByText('Are you sure?')).toBeNull();
    expect(btn.getAttribute('aria-label')).toBe('Are you sure?');
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe('Are you sure?');

    // Disarm via Escape, then simulate a wide button where the label fits
    await user.keyboard('{Escape}');
    expect(btn.getAttribute('data-armed')).toBeNull();

    clientWidthSpy.mockReturnValue(140);
    scrollWidthSpy.mockReturnValue(110);
    rerender(
      <ConfirmButton ariaLabel="Cancel pending" onConfirm={onConfirm}>
        Cancel
      </ConfirmButton>,
    );

    await user.click(btn);
    expect(within(btn).getByText('Are you sure?')).toBeTruthy();
    expect(within(btn).queryByText('Sure?')).toBeNull();
  });

  it('re-checks overflow on ResizeObserver callback while armed and disconnects on disarm', async () => {
    let resizeCallback: ResizeObserverCallback | null = null;
    const observe = vi.fn();
    const disconnect = vi.fn();

    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallback = cb;
      }
      observe = observe;
      unobserve = vi.fn();
      disconnect = disconnect;
    }

    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    let buttonWidth = 64;
    vi.spyOn(HTMLButtonElement.prototype, 'clientWidth', 'get').mockImplementation(
      () => buttonWidth,
    );
    vi.spyOn(HTMLSpanElement.prototype, 'scrollWidth', 'get').mockReturnValue(110);

    const { user } = renderWithProviders(
      <ConfirmButton ariaLabel="Delete item" onConfirm={vi.fn()}>
        Delete
      </ConfirmButton>,
    );

    const btn = screen.getByRole('button', { name: 'Delete item' });
    await user.click(btn);

    expect(observe).toHaveBeenCalledWith(btn);
    expect(within(btn).getByText('Sure?')).toBeTruthy();

    // Initial ResizeObserver notification is ignored; subsequent resize widens button
    act(() => {
      resizeCallback?.([], {} as ResizeObserver);
    });
    buttonWidth = 150;
    act(() => {
      resizeCallback?.([], {} as ResizeObserver);
    });

    expect(within(btn).getByText('Are you sure?')).toBeTruthy();

    await user.keyboard('{Escape}');
    expect(disconnect).toHaveBeenCalled();
  });

  it('shows custom short confirmLabel "Discard" on iconOnly buttons', async () => {
    const onConfirm = vi.fn();
    const { user } = renderWithProviders(
      <ConfirmButton iconOnly ariaLabel="Discard draft" confirmLabel="Discard" onConfirm={onConfirm}>
        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
      </ConfirmButton>,
    );

    const btn = screen.getByRole('button', { name: 'Discard draft' });
    await user.click(btn);

    expect(within(btn).getByText('Discard')).toBeTruthy();
    expect(btn.getAttribute('aria-label')).toBe('Discard');
    expect(onConfirm).not.toHaveBeenCalled();

    await user.click(btn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('disarms on blur and Escape, and shows spinner when busy-armed', async () => {
    let resolveConfirm: () => void = () => undefined;
    const onConfirm = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveConfirm = resolve;
        }),
    );

    const { user } = renderWithProviders(
      <ConfirmButton iconOnly ariaLabel="Remove item" onConfirm={onConfirm}>
        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
      </ConfirmButton>,
    );

    const btn = screen.getByRole('button', { name: 'Remove item' }) as HTMLButtonElement;

    // Blur disarms
    await user.click(btn);
    expect(within(btn).getByText('Sure?')).toBeTruthy();
    fireEvent.blur(btn);
    expect(btn.getAttribute('data-armed')).toBeNull();

    // Escape disarms
    await user.click(btn);
    expect(within(btn).getByText('Sure?')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(btn.getAttribute('data-armed')).toBeNull();

    // Busy-armed shows spinner and hides "Sure?" text on iconOnly
    await user.click(btn);
    await user.click(btn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(within(btn).queryByText('Sure?')).toBeNull();
    expect(btn.querySelector('.animate-spin')).toBeTruthy();

    await act(async () => {
      resolveConfirm();
    });
    expect(btn.getAttribute('data-armed')).toBeNull();
  });
});
