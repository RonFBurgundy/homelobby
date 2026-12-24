import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ConnectionItem } from '@homelobby/shared';
import { ConnectionsList } from '../../settings/ConnectionsSection';

function item(overrides: Partial<ConnectionItem> = {}): ConnectionItem {
  return {
    slug: 'alpha',
    name: 'Alpha',
    description: 'First thing.',
    icon: 'server',
    state: 'reachable',
    env: [],
    features: [],
    checkedAt: null,
    testable: false,
    ...overrides,
  };
}

const render = (connections: ConnectionItem[]): string =>
  renderToStaticMarkup(<ConnectionsList connections={connections} />);

describe('ConnectionsList', () => {
  it.each([
    ['reachable', 'Reachable'],
    ['unreachable', 'Not responding'],
    ['configured', 'Set up'],
    ['incomplete', 'Missing settings'],
    ['not_configured', 'Not set up'],
  ] as const)('labels %s as %s', (state, label) => {
    const html = render([item({ state })]);
    expect(html).toContain(`${label}</span>`);
  });

  it('lists missing required and unset optional names, never set ones', () => {
    const html = render([
      item({
        state: 'incomplete',
        env: [
          { name: 'ALPHA_URL', required: true, set: true, kind: 'url' },
          { name: 'ALPHA_KEY', required: true, set: false, kind: 'secret' },
          { name: 'ALPHA_EXTRA', required: false, set: false, kind: 'text' },
          { name: 'ALPHA_OTHER', required: false, set: true, kind: 'text' },
        ],
      }),
    ]);
    expect(html).toContain('Still needed');
    expect(html).toContain('>ALPHA_KEY<');
    expect(html).toContain('Optional');
    expect(html).toContain('>ALPHA_EXTRA<');
    expect(html).not.toContain('ALPHA_URL');
    expect(html).not.toContain('ALPHA_OTHER');
    expect(html).toContain('Copy names');
  });

  it('shows no variable names for rows that are set up', () => {
    const html = render([
      item({ state: 'reachable', env: [{ name: 'ALPHA_KEY', required: true, set: false, kind: 'secret' }] }),
    ]);
    expect(html).not.toContain('ALPHA_KEY');
    expect(html).not.toContain('Copy names');
  });

  it('puts set-up services before a separate Not set up group', () => {
    const html = render([
      item({ slug: 'z', name: 'Zeta', state: 'not_configured' }),
      item({ slug: 'a', name: 'Alpha', state: 'reachable' }),
    ]);
    const heading = html.indexOf('>Not set up</h3>');
    expect(heading).toBeGreaterThan(-1);
    expect(html.indexOf('Alpha')).toBeLessThan(heading);
    expect(html.indexOf('Zeta')).toBeGreaterThan(heading);
  });

  it('omits the Not set up heading when everything is set up', () => {
    expect(render([item()])).not.toContain('</h3>');
  });

  it('renders an empty list message', () => {
    const html = render([]);
    expect(html).toContain('does not report any connections');
    expect(html).not.toContain('Reachable means');
  });

  it('adds the reachable caveat and renders no URL, link or input', () => {
    const html = render([
      item({ description: 'Plain description.' }),
      item({ slug: 'b', name: 'Beta', state: 'not_configured', env: [{ name: 'BETA_URL', required: true, set: false, kind: 'url' }] }),
    ]);
    expect(html).toContain('Reachable means the service answered. It does not check the key.');
    expect(html.replace(/<svg[\s\S]*?<\/svg>/g, '')).not.toMatch(/https?:\/\//);
    expect(html).not.toContain('<a ');
    expect(html).not.toContain('<input');
    expect(html).not.toContain('<form');
  });

  it('shows a health detail line with its tone, and nothing when the service reports none', () => {
    const withDetail = render([
      item({ details: [{ label: 'Hardcover sync scheduler', value: 'Stale or failing (last cycle 8h ago)', tone: 'warn' }] }),
    ]);
    expect(withDetail).toContain('Hardcover sync scheduler');
    expect(withDetail).toContain('Stale or failing (last cycle 8h ago)');
    expect(withDetail).toContain('text-amber');
    expect(render([item()])).not.toContain('health');
  });
});
