import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

/** Opens the eye popover, if it is not already open, and returns it. */
export async function openViewOptions(user: UserEvent): Promise<HTMLElement> {
  const open = screen.queryByRole('dialog', { name: 'View options' });
  if (open) return open;
  await user.click(await screen.findByRole('button', { name: /^View options/ }));
  return screen.getByRole('dialog', { name: 'View options' });
}

/** Picks a pill in the eye popover, then closes it. */
export async function pick(user: UserEvent, name: string): Promise<void> {
  const popover = await openViewOptions(user);
  await user.click(await within(popover).findByRole('button', { name }));
  await user.keyboard('{Escape}');
}
