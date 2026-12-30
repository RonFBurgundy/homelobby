// @vitest-environment happy-dom
import { screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '../../../../test/dom';
import { TabStrip, type TabStripItem } from '../../../ui/TabStrip';
import { ToggleRow, type ToggleRowVariant } from '../../../ui/ToggleRow';
import { ToolButton } from '../../../ui/ToolButton';
import { ViewToolbar } from '../../../ui/ViewToolbar';

const TABS: readonly TabStripItem[] = [
  { id: 'a', label: 'Alpha' },
  { id: 'b', label: 'Beta' },
  { id: 'c', label: 'Gamma' },
];

function Tabs({ onSelect }: { readonly onSelect: (id: string) => void }): JSX.Element {
  const [active, setActive] = useState('a');
  return (
    <TabStrip
      items={TABS}
      activeId={active}
      ariaLabel="Sections"
      onSelect={(id) => {
        onSelect(id);
        setActive(id);
      }}
    />
  );
}

function selected(): string | null {
  return screen.getByRole('tab', { selected: true }).textContent;
}

describe('TabStrip', () => {
  it('selects a tab on click and moves with arrows, Home and End, wrapping', async () => {
    const onSelect = vi.fn();
    const { user } = renderWithProviders(<Tabs onSelect={onSelect} />);

    await user.click(screen.getByRole('tab', { name: 'Beta' }));
    expect(onSelect).toHaveBeenLastCalledWith('b');
    expect(selected()).toBe('Beta');

    const steps: ReadonlyArray<readonly [string, string, string]> = [
      ['{ArrowRight}', 'c', 'Gamma'],
      ['{ArrowRight}', 'a', 'Alpha'],
      ['{ArrowLeft}', 'c', 'Gamma'],
      ['{Home}', 'a', 'Alpha'],
      ['{End}', 'c', 'Gamma'],
    ];
    for (const [key, id, label] of steps) {
      await user.keyboard(key);
      expect(onSelect).toHaveBeenLastCalledWith(id);
      expect(selected()).toBe(label);
      expect(document.activeElement?.textContent).toBe(label);
    }
  });

  it('ignores unrelated keys', async () => {
    const onSelect = vi.fn();
    const { user } = renderWithProviders(<Tabs onSelect={onSelect} />);
    screen.getByRole('tab', { name: 'Alpha' }).focus();
    await user.keyboard('{ArrowDown}');
    expect(onSelect).not.toHaveBeenCalled();
  });
});

function Toggle({
  onChange,
  variant,
  disabled,
}: {
  readonly onChange: (checked: boolean) => void;
  readonly variant: ToggleRowVariant;
  readonly disabled?: boolean;
}): JSX.Element {
  const [checked, setChecked] = useState(false);
  return (
    <ToggleRow
      label="Email me"
      description="Once a day"
      variant={variant}
      disabled={disabled}
      checked={checked}
      onChange={(next) => {
        onChange(next);
        setChecked(next);
      }}
    />
  );
}

describe('ToggleRow', () => {
  it.each(['boxed', 'bare', 'inline', 'compact'] as const)(
    '%s: toggles from the label text and from Space',
    async (variant) => {
      const onChange = vi.fn();
      const { user } = renderWithProviders(<Toggle onChange={onChange} variant={variant} />);
      const box = screen.getByRole<HTMLInputElement>('checkbox', { name: /Email me/ });

      await user.click(screen.getByText('Email me'));
      expect(onChange).toHaveBeenLastCalledWith(true);
      expect(box.checked).toBe(true);

      box.focus();
      await user.keyboard(' ');
      expect(onChange).toHaveBeenLastCalledWith(false);
      expect(box.checked).toBe(false);
    },
  );

  it('does nothing while disabled', async () => {
    const onChange = vi.fn();
    const { user } = renderWithProviders(<Toggle onChange={onChange} variant="boxed" disabled />);
    await user.click(screen.getByText('Email me'));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole<HTMLInputElement>('checkbox').checked).toBe(false);
  });
});

describe('ToolButton', () => {
  it('runs on click and on Enter and Space', async () => {
    const onClick = vi.fn();
    const { user } = renderWithProviders(<ToolButton icon={null} label="Copy" onClick={onClick} />);
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    expect(onClick).toHaveBeenCalledTimes(3);
  });

  it('blocks clicks while disabled', async () => {
    const onClick = vi.fn();
    const { user } = renderWithProviders(
      <ToolButton icon={null} label="Copy" disabled title="Not available" onClick={onClick} />,
    );
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Copy' });
    await user.click(button);
    expect(button.disabled).toBe(true);
    expect(button.title).toBe('Not available');
    expect(onClick).not.toHaveBeenCalled();
  });

  it('blocks clicks while busy and shows the busy label', async () => {
    const onClick = vi.fn();
    const { user } = renderWithProviders(
      <ToolButton icon={null} label="Send" busy busyLabel="Sending" onClick={onClick} />,
    );
    const button = screen.getByRole('button', { name: 'Send' });
    await user.click(button);
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(button.textContent).toBe('Sending');
    expect(onClick).not.toHaveBeenCalled();
  });

  it('uses the label as the tooltip when icon only', async () => {
    const onClick = vi.fn();
    const { user } = renderWithProviders(
      <ToolButton iconOnly icon={<svg />} label="Trailer" onClick={onClick} />,
    );
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Trailer' });
    expect(button.title).toBe('Trailer');
    expect(button.textContent).toBe('');
    await user.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('ViewToolbar', () => {
  it('refreshes once per click', async () => {
    const onRefresh = vi.fn();
    const { user } = renderWithProviders(
      <ViewToolbar onRefresh={onRefresh} refreshLabel="Refresh requests" />,
    );
    await user.click(screen.getByRole('button', { name: 'Refresh requests' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('blocks the refresh key while refreshing', async () => {
    const onRefresh = vi.fn();
    const { user } = renderWithProviders(<ViewToolbar onRefresh={onRefresh} refreshing />);
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Refresh' });
    await user.click(button);
    expect(button.disabled).toBe(true);
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
