// @vitest-environment happy-dom
import { cleanup, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderWithProviders } from '../../../test/dom';
import { ViewOptionsButton, ViewOptionsGroup, ViewOptionsPills } from '../ViewOptions';

function Harness(): JSX.Element {
  const [active, setActive] = useState<string>('new');
  return (
    <>
      <ViewOptionsButton activeCount={active === 'new' ? 0 : 1}>
        <ViewOptionsGroup title="Show">
          <ViewOptionsPills
            ariaLabel="Feeds"
            items={[
              { id: 'new', label: 'New' },
              { id: 'hot', label: 'Popular' },
            ]}
            activeId={active}
            onSelect={setActive}
          />
        </ViewOptionsGroup>
      </ViewOptionsButton>
      <p>outside</p>
      <button type="button">elsewhere</button>
    </>
  );
}

const eye = (): HTMLElement => screen.getByRole('button', { name: /^View options/ });
const popover = (): HTMLElement | null => screen.queryByRole('dialog', { name: 'View options' });
const pill = (name: string): HTMLElement => screen.getByRole('button', { name });

afterEach(cleanup);

describe('ViewOptionsButton', () => {
  it('opens on tap, takes focus, and closes on a second tap', async () => {
    const { user } = renderWithProviders(<Harness />);
    expect(eye().getAttribute('aria-haspopup')).toBe('dialog');
    expect(eye().getAttribute('aria-expanded')).toBe('false');
    expect(popover()).toBeNull();

    await user.click(eye());
    expect(eye().getAttribute('aria-expanded')).toBe('true');
    expect(popover()?.contains(document.activeElement)).toBe(true);
    expect(screen.getByRole('heading', { name: 'Show' })).toBeTruthy();

    await user.click(eye());
    expect(popover()).toBeNull();
  });

  it('stays open across picks and marks the pressed pill', async () => {
    const { user } = renderWithProviders(<Harness />);
    await user.click(eye());
    expect(pill('New').getAttribute('aria-pressed')).toBe('true');

    await user.click(pill('Popular'));
    expect(popover()).toBeTruthy();
    expect(pill('Popular').getAttribute('aria-pressed')).toBe('true');
    expect(pill('New').getAttribute('aria-pressed')).toBe('false');
    expect(eye().textContent).toBe('(1)');
  });

  it('closes on Escape and returns focus to the key', async () => {
    const { user } = renderWithProviders(<Harness />);
    await user.click(eye());
    await user.keyboard('{Escape}');
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(eye());
  });

  it('closes on an outside click', async () => {
    const { user } = renderWithProviders(<Harness />);
    await user.click(eye());
    await user.click(screen.getByText('outside'));
    expect(popover()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(eye()));

    await user.click(eye());
    await user.click(pill('elsewhere'));
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(pill('elsewhere'));
  });

  it('returns to the key when tabbing off the end', async () => {
    const { user } = renderWithProviders(<Harness />);
    await user.click(eye());
    await user.tab();
    await user.tab();
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(eye());
  });
});
