import { Newspaper as FakeIcon } from 'lucide-react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DiscoverView } from '../views/DiscoverView';
import {
  createDefaultDiscoverRegistry,
  type DiscoverRowProvider,
} from '../../discover';
import { ALL_FEATURES } from './all-features';

function makeProvider(fills: boolean, withFooter = false): DiscoverRowProvider {
  return {
    id: 'fakeplay',
    order: 90,
    useProvider() {
      return {
        load: { start: () => Promise.resolve(null), apply: () => undefined },
        configured: true,
        buildRows: () => [],
      };
    },
    filters: [
      {
        id: 'fakeplay',
        label: 'Fakeplay',
        icon: FakeIcon,
        order: 70,
        toolbar: () => <button type="button">FAKE-TOOLBAR</button>,
        fillsView: () => fills,
        ...(withFooter ? { footer: () => <div>FAKE-FOOTER</div> } : {}),
        render: () => <div>FAKE-BODY</div>,
      },
    ],
  };
}

function render(registry: ReturnType<typeof createDefaultDiscoverRegistry>, filter: string): string {
  return renderToStaticMarkup(
    <DiscoverView
      availableFeatures={ALL_FEATURES}
      active={false}
      isAdmin={false}
      csrfToken={null}
      userId={1}
      initialFilter={filter}
      onNavigate={() => undefined}
      registry={registry}
    />,
  );
}

describe('filter toolbar and fillsView slots', () => {
  it('renders the active filter toolbar control and a non-scrolling body when fillsView is true', () => {
    const registry = createDefaultDiscoverRegistry();
    registry.register(makeProvider(true));
    const html = render(registry, 'fakeplay');
    expect(html).toContain('FAKE-TOOLBAR');
    expect(html).toContain('FAKE-BODY');
    expect(html.indexOf('discover-quick-search')).toBeGreaterThan(-1);
    expect(html.indexOf('FAKE-TOOLBAR')).toBeGreaterThan(html.indexOf('discover-quick-search'));
    expect(html).toContain('overflow-hidden">');
    expect(html).not.toContain('overflow-y-auto pt-4');
  });

  it('keeps the scrolling body when fillsView is false and hides the toolbar on other filters', () => {
    const registry = createDefaultDiscoverRegistry();
    registry.register(makeProvider(false));
    expect(render(registry, 'fakeplay')).toContain('overflow-y-auto pt-4');
    expect(render(registry, 'all')).not.toContain('FAKE-TOOLBAR');
  });

  it('replaces the default footer with the filter footer, in both body modes', () => {
    for (const fills of [true, false]) {
      const registry = createDefaultDiscoverRegistry();
      registry.register(makeProvider(fills, true));
      const html = render(registry, 'fakeplay');
      expect(html).toContain('FAKE-FOOTER');
      expect(html).not.toContain('Discover footer');
    }
  });

  it('keeps the default footer when the filter has none', () => {
    const registry = createDefaultDiscoverRegistry();
    registry.register(makeProvider(false));
    const html = render(registry, 'fakeplay');
    expect(html).toContain('Discover footer');
    expect(html).not.toContain('FAKE-FOOTER');
  });
});
