// @vitest-environment happy-dom
import { screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Modal } from '../../components/ui/Modal';
import { renderWithProviders, stubFetch } from '../dom';

function InteractiveWidget() {
  const [count, setCount] = useState(0);
  const [choice, setChoice] = useState('alpha');
  const [modalOpen, setModalOpen] = useState(false);

  return (
    <div>
      <button type="button" onClick={() => setCount((c) => c + 1)}>
        Increment
      </button>
      <span data-testid="count">{count}</span>

      <label htmlFor="choice-select">Choice</label>
      <select
        id="choice-select"
        value={choice}
        onChange={(e) => setChoice(e.target.value)}
      >
        <option value="alpha">Alpha</option>
        <option value="beta">Beta</option>
      </select>
      <span data-testid="choice">{choice}</span>

      <button type="button" onClick={() => setModalOpen(true)}>
        Open Modal
      </button>
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Demo Dialog">
        <p>Modal body content</p>
      </Modal>
    </div>
  );
}

describe('DOM test environment', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('supports clicking buttons and selecting options via userEvent', async () => {
    const { user } = renderWithProviders(<InteractiveWidget />);

    expect(screen.getByTestId('count').textContent).toBe('0');
    await user.click(screen.getByRole('button', { name: 'Increment' }));
    expect(screen.getByTestId('count').textContent).toBe('1');

    expect(screen.getByTestId('choice').textContent).toBe('alpha');
    await user.selectOptions(screen.getByLabelText('Choice'), 'beta');
    expect(screen.getByTestId('choice').textContent).toBe('beta');
  });

  it('finds portalled Modal content with screen.getByRole("dialog")', async () => {
    const { user } = renderWithProviders(<InteractiveWidget />);

    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Open Modal' }));

    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeTruthy();
    expect(dialog.textContent).toContain('Modal body content');
  });

  it('records POST body and fails loudly on unmatched requests via stubFetch', async () => {
    const { calls } = stubFetch({
      'POST /api/items': (init: RequestInit | undefined) => ({ ok: true, echo: init?.body }),
    });

    const res = await fetch('/api/items', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'test' }),
    });
    const data = (await res.json()) as { ok: boolean; echo: string };

    expect(data.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe('POST');
    expect(calls[0]?.path).toBe('/api/items');
    expect(calls[0]?.init?.body).toBe(JSON.stringify({ name: 'test' }));

    await expect(fetch('/api/unknown')).rejects.toThrow('Unmatched fetch: GET /api/unknown');
  });
});
