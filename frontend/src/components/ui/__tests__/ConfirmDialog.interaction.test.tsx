// @vitest-environment happy-dom
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/dom';
import { ConfirmDialog } from '../ConfirmDialog';

describe('ConfirmDialog interactions', () => {
  it('runs onConfirm once when the confirm button is clicked', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    const { user } = renderWithProviders(
      <ConfirmDialog
        open
        title="Discard changes"
        message="You have unsaved changes."
        confirmLabel="Discard"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Discard' }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('runs onCancel when Cancel is clicked or Escape is pressed', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    const { user } = renderWithProviders(
      <ConfirmDialog
        open
        title="Discard changes"
        message="You have unsaved changes."
        cancelLabel="Keep editing"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    await user.click(screen.getByText('Keep editing'));
    expect(onCancel).toHaveBeenCalledTimes(1);

    await user.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('disables confirm and cancel while busy and ignores Escape', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    const { user } = renderWithProviders(
      <ConfirmDialog
        open
        title="Discard changes"
        message="You have unsaved changes."
        confirmLabel="Discard"
        busy
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    const confirmBtn = screen.getByRole('button', { name: 'Discard' }) as HTMLButtonElement;
    const cancelBtn = screen.getByRole('button', { name: 'Cancel' }) as HTMLButtonElement;

    expect(confirmBtn.disabled).toBe(true);
    expect(confirmBtn.getAttribute('aria-busy')).toBe('true');
    expect(cancelBtn.disabled).toBe(true);

    await user.click(confirmBtn);
    await user.keyboard('{Escape}');

    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('renders error text inside an alert', () => {
    renderWithProviders(
      <ConfirmDialog
        open
        title="Discard changes"
        message="You have unsaved changes."
        error="Failed to save draft"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Failed to save draft');
  });
});
