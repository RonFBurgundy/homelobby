import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { UserStat } from '@homelobby/shared';
import { DiscoverFooter, LED_LEGEND } from '../ui';

const STATS: UserStat[] = [
  { id: 'tautulli:plays', label: 'Plays (30d)', value: '42', hint: 'Last 30 days', serviceSlug: 'tautulli' },
  { id: 'fake-second:things', label: 'Things', value: '7 & 8', serviceSlug: 'fake-second' },
];

describe('DiscoverFooter legend', () => {
  it('lists all six status lights with their labels', () => {
    const html = renderToStaticMarkup(<DiscoverFooter stats={[]} />);
    expect(LED_LEGEND).toHaveLength(6);
    for (const entry of LED_LEGEND) {
      expect(html).toContain(`>${entry.text}</span>`);
    }
    for (const text of [
      'Available',
      'Partially available',
      'Processing / downloading',
      'Requested, waiting for approval',
      'Declined or failed',
      'Paused / not monitored',
    ]) {
      expect(html).toContain(text);
    }
    expect(html).toContain('aria-label="Status lights"');
  });

  it('omits the stats strip when there are no stats', () => {
    const html = renderToStaticMarkup(<DiscoverFooter stats={[]} />);
    expect(html).not.toContain('Your stats');
    expect(html).not.toContain('Loading stats');
  });

  it('reserves a stats skeleton row while loading with empty stats', () => {
    const html = renderToStaticMarkup(<DiscoverFooter stats={[]} loading />);
    expect(html).toContain('aria-label="Loading stats"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('min-h-[4.5rem]');
    expect(html).not.toContain('Your stats');
  });

  it('renders every returned stat generically, whatever integration provided it', () => {
    const html = renderToStaticMarkup(<DiscoverFooter stats={STATS} />);
    expect(html).toContain('Your stats');
    expect(html).toContain('Plays (30d)');
    expect(html).toContain('>42<');
    expect(html).toContain('title="Last 30 days"');
    expect(html).toContain('Things');
    expect(html).toContain('7 &amp; 8');
    expect((html.match(/<li /g) ?? []).length).toBe(LED_LEGEND.length + STATS.length);
  });

  it('wraps instead of overflowing horizontally', () => {
    const html = renderToStaticMarkup(<DiscoverFooter stats={STATS} />);
    expect(html).toContain('flex flex-wrap');
    expect(html).not.toContain('overflow-x');
  });
});
