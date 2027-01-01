// @vitest-environment happy-dom
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/dom';
import { ConfirmDialog } from '../ConfirmDialog';

describe('ConfirmDialog interaction', () => {
  it('renders nothing when closed', () => {
    renderWithProviders(
      <ConfirmDialog
        open={false}
        title="Reset item"
        message="This will reset the item."
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('invokes onConfirm and onCancel when their buttons are clicked', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const { user } = renderWithProviders(
      <ConfirmDialog
        open
        title="Reset item"
        message="This will reset the item."
        confirmLabel="Confirm reset"
        cancelLabel="Keep it"
        tone="default"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    expect(screen.getByRole('dialog', { name: 'Reset item' })).toBeTruthy();
    expect(screen.getByText('This will reset the item.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Confirm reset' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();

    const cancelButtons = screen.getAllByRole('button', { name: 'Keep it' });
    expect(cancelButtons).toHaveLength(2);
    await user.click(screen.getByText('Keep it'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('disables actions and blocks Escape dismissal while busy', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const { user } = renderWithProviders(
      <ConfirmDialog
        open
        title="Reset item"
        message="Working on it."
        confirmLabel="Reset"
        cancelLabel="Cancel"
        busy
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    const confirmBtn = screen.getByRole('button', { name: 'Reset' });
    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
    expect((confirmBtn as HTMLButtonElement).disabled).toBe(true);
    expect(confirmBtn.getAttribute('aria-busy')).toBe('true');
    expect((cancelBtn as HTMLButtonElement).disabled).toBe(true);

    await user.click(confirmBtn);
    await user.click(cancelBtn);
    await user.keyboard('{Escape}');

    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('displays error alert while keeping actions usable', async () => {
    const onConfirm = vi.fn();
    const { user } = renderWithProviders(
      <ConfirmDialog
        open
        title="Reset item"
        message="Try again?"
        confirmLabel="Retry"
        error="Server returned 500"
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
    );

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Server returned 500');

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
