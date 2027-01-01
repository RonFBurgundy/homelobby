// @vitest-environment happy-dom
import { cleanup, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../test/dom';
import { ToolRowContext, type ToolRowRefresh } from '../toolRow';
import { ViewToolbar } from '../ViewToolbar';

function Page({ onRefresh }: { readonly onRefresh: () => void }): JSX.Element {
  return (
    <ViewToolbar
      filters={<p>the filters</p>}
      right={<button type="button">Add</button>}
      onRefresh={onRefresh}
      refreshLabel="Refresh page"
    />
  );
}

afterEach(cleanup);

describe('ViewToolbar', () => {
  it('draws its own eye and refresh when standalone', async () => {
    const onRefresh = vi.fn();
    const { user } = renderWithProviders(<Page onRefresh={onRefresh} />);
    await user.click(screen.getByRole('button', { name: 'Refresh page' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'View options' }));
    expect(screen.getByText('the filters')).toBeTruthy();
  });

  it('moves its tools into the tool row, lends Refresh and takes it back on unmount', async () => {
    const onRefresh = vi.fn();
    const setRefresh = vi.fn<(handler: ToolRowRefresh | null) => void>();
    function Host(): JSX.Element {
      const [target, setTarget] = useState<HTMLDivElement | null>(null);
      const [open, setOpen] = useState<boolean>(true);
      return (
        <>
          <div ref={setTarget} data-testid="row" />
          <button type="button" onClick={() => setOpen(false)}>
            Close page
          </button>
          <div data-testid="body">
            <ToolRowContext.Provider value={{ target, setRefresh }}>
              {open && <Page onRefresh={onRefresh} />}
            </ToolRowContext.Provider>
          </div>
        </>
      );
    }
    const { user } = renderWithProviders(<Host />);

    const row = screen.getByTestId('row');
    expect(screen.getByTestId('body').childElementCount).toBe(0);
    expect(row.contains(screen.getByRole('button', { name: 'View options' }))).toBe(true);
    expect(row.contains(screen.getByRole('button', { name: 'Add' }))).toBe(true);
    expect(screen.queryByRole('button', { name: 'Refresh page' })).toBeNull();

    const registered = setRefresh.mock.lastCall?.[0];
    expect(registered?.label).toBe('Refresh page');
    expect(registered?.refreshing).toBe(false);
    registered?.onRefresh();
    expect(onRefresh).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Close page' }));
    expect(setRefresh.mock.lastCall?.[0]).toBeNull();
    expect(row.childElementCount).toBe(0);
  });

  it('keeps a left group in place when embedded', () => {
    renderWithProviders(
      <ToolRowContext.Provider value={{ target: null, setRefresh: vi.fn() }}>
        <ViewToolbar left={<button type="button">Tab</button>} />
      </ToolRowContext.Provider>,
    );
    expect(screen.getByRole('button', { name: 'Tab' })).toBeTruthy();
  });
});
