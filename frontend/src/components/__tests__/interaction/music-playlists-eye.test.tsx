// @vitest-environment happy-dom
import { cleanup, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders, stubFetch } from '../../../test/dom';
import { ToolRowContext } from '../../ui/toolRow';
import { TrackseerrRequestsPanel } from '../../views/requests/TrackseerrRequestsPanel';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Host(): JSX.Element {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  return (
    <>
      <div ref={setTarget} data-testid="tool-row" />
      <ToolRowContext.Provider value={{ target, setRefresh: () => undefined }}>
        <TrackseerrRequestsPanel active csrfToken="csrf" userId={7} tabs={['playlists', 'mixes']} />
      </ToolRowContext.Provider>
    </>
  );
}

describe('Music Playlists and Mixes eye key', () => {
  it('stays in the tool row and says there is nothing to filter', async () => {
    stubFetch({
      'GET /api/requests/music/playlists': { configured: true, playlists: [], trackseerrUrl: null },
      'GET /api/requests/music/mixes': { configured: true, mixes: [], maxMixes: 10 },
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { user } = renderWithProviders(<Host />);
    const row = screen.getByTestId('tool-row');

    await user.click(within(row).getByRole('button', { name: 'View options' }));
    expect(
      within(screen.getByRole('dialog', { name: 'View options' })).getByText(
        'Playlists have no filters.',
      ),
    ).toBeTruthy();

    await user.click(screen.getByRole('tab', { name: 'Mixes' }));
    await user.click(within(row).getByRole('button', { name: 'View options' }));
    const dialog = screen.getByRole('dialog', { name: 'View options' });
    expect(within(dialog).getByText('Mixes have no filters.')).toBeTruthy();
    expect(screen.queryByText('Playlists have no filters.')).toBeNull();
  });
});
