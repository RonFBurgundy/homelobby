import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Bell, Shield, User } from 'lucide-react';
import { TabStrip, nextTabIndex, type TabStripItem } from '../TabStrip';

const ITEMS: readonly TabStripItem[] = [
  { id: 'profile', label: 'Profile', icon: User, title: 'Your profile' },
  { id: 'notifications', label: 'Notifications', icon: Bell, title: 'Alert prefs' },
  { id: 'security', label: 'Security', icon: Shield, title: 'Passkeys & sessions' },
];

describe('nextTabIndex', () => {
  it('moves left and right with wrap-around', () => {
    expect(nextTabIndex(0, 'ArrowLeft', 3)).toBe(2);
    expect(nextTabIndex(2, 'ArrowLeft', 3)).toBe(1);
    expect(nextTabIndex(2, 'ArrowRight', 3)).toBe(0);
    expect(nextTabIndex(0, 'ArrowRight', 3)).toBe(1);
  });

  it('jumps to first and last on Home and End', () => {
    expect(nextTabIndex(2, 'Home', 3)).toBe(0);
    expect(nextTabIndex(0, 'End', 3)).toBe(2);
  });

  it('returns null for unhandled keys or empty tablists', () => {
    expect(nextTabIndex(0, 'Enter', 3)).toBeNull();
    expect(nextTabIndex(0, 'ArrowDown', 3)).toBeNull();
    expect(nextTabIndex(0, 'ArrowRight', 0)).toBeNull();
  });
});

describe('TabStrip', () => {
  it('renders a single non-wrapping tablist with active indicator and roving tabindex', () => {
    const html = renderToStaticMarkup(
      <TabStrip
        items={ITEMS}
        activeId="notifications"
        onSelect={() => undefined}
        ariaLabel="Account sections"
      />,
    );

    expect(html.match(/role="tablist"/g)).toHaveLength(1);
    expect(html.match(/role="tab"/g)).toHaveLength(3);
    expect(html).toContain('aria-label="Account sections"');
    expect(html).not.toContain('flex-wrap');
    expect(html).toContain('overflow-x-auto');
    expect(html).toContain('whitespace-nowrap');

    // Only the active tab is selected, has tabindex=0, and renders the amber LED indicator.
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html.match(/aria-selected="false"/g)).toHaveLength(2);
    expect(html.match(/tabindex="0"/g)).toHaveLength(1);
    expect(html.match(/tabindex="-1"/g)).toHaveLength(2);
    expect(html.match(/class="tape-deck-indicator"/g)).toHaveLength(1);

    const activeBtn = html.match(/data-active="true"[^>]*>.*?<\/button>/)?.[0] ?? '';
    expect(activeBtn).toContain('Notifications');
    expect(activeBtn).toContain('tape-deck-indicator');
    expect(activeBtn).toContain('tabindex="0"');
  });

  it('renders trailing controls outside the tablist scroller on the same row', () => {
    const html = renderToStaticMarkup(
      <TabStrip
        items={ITEMS}
        activeId="profile"
        onSelect={() => undefined}
        ariaLabel="Account sections"
        trailing={<button type="button" aria-label="Refresh account">Refresh</button>}
      />,
    );

    const tablistEnd = html.indexOf('</div>', html.indexOf('role="tablist"'));
    const trailingPos = html.indexOf('aria-label="Refresh account"');
    expect(trailingPos).toBeGreaterThan(tablistEnd);
    expect(html).not.toContain('flex-wrap');
  });
});
