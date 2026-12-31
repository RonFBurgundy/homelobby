// @vitest-environment happy-dom
import { cleanup, screen, within } from '@testing-library/react';
import { Library } from 'lucide-react';
import { lazy, type ComponentType } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TitleActionsProvider } from '../../../actions';
import { createDiscoverSectionRegistry } from '../../../discover/sections';
import { clearMusicOnboardingCache } from '../../../discover/providers/music';
import { FeaturesProvider } from '../../../features';
import type { PageContext } from '../../../pages';
import { DiscoverWithTypeKeys, typeKey } from '../../../test/discoverKeys';
import { renderWithProviders, stubFetch, type FetchRoutes } from '../../../test/dom';
import type { DiscoverViewProps } from '../../views/DiscoverView';
import { ALL_FEATURES } from '../all-features';

const PATHS: Record<string, unknown> = {
  '/api/banners': { banners: [] },
  '/api/account/discover-layout': { rows: [] },
  '/api/stats/footer': { stats: [] },
  '/api/requests/recent': { items: [] },
};

/** Holds the taste source lookup until released. */
function gatedSources(sources: readonly unknown[]): () => void {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const routes: FetchRoutes = {};
  for (const [path, body] of Object.entries(PATHS)) routes[`GET ${path}`] = body;
  routes['GET /api/taste/sources'] = async () => {
    await gate;
    return { sources };
  };
  stubFetch(routes);
  return () => release();
}

function mount(extra: Partial<DiscoverViewProps> = {}) {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  return renderWithProviders(
    <FeaturesProvider available={ALL_FEATURES}>
      <TitleActionsProvider
        csrfToken="csrf-1"
        userId={1}
        isAdmin={false}
        navigate={vi.fn()}
        initialSavedItems={[]}
        initialQuotas={[]}
        skipFetch
      >
        <DiscoverWithTypeKeys
          active
          isAdmin={false}
          csrfToken="csrf-1"
          userId={1}
          availableFeatures={ALL_FEATURES}
          onNavigate={vi.fn()}
          {...extra}
        />
      </TitleActionsProvider>
    </FeaturesProvider>,
  );
}

function toolRow(): HTMLElement {
  const row = screen.getByRole('searchbox').closest('form')?.parentElement;
  if (!row) throw new Error('no tool row');
  return row;
}

const keys = (): string[] =>
  within(toolRow())
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? '');

const viewKey = (name: 'Rows view' | 'Map view'): HTMLElement =>
  within(toolRow()).getByRole('button', { name });

afterEach(() => {
  cleanup();
  clearMusicOnboardingCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe('the Music view keys never move the tool row', () => {
  it('holds their place, disabled, while the sources load, then comes alive', async () => {
    const release = gatedSources([{ id: 'plex', label: 'Plex' }]);
    const { user } = mount();
    await user.click(typeKey('Music'));
    const before = keys();
    for (const name of ['Rows view', 'Map view'] as const) {
      expect(viewKey(name).getAttribute('aria-disabled')).toBe('true');
      expect(viewKey(name).getAttribute('title')).toBe('Loading…');
    }
    await user.click(viewKey('Map view'));
    expect(viewKey('Map view').getAttribute('aria-pressed')).toBe('false');

    release();
    await vi.waitFor(() =>
      expect(viewKey('Map view').getAttribute('aria-disabled')).toBe('false'),
    );
    expect(keys()).toEqual(before);
  });

  it('keeps both keys with Map disabled, and says why, when there is no source', async () => {
    const release = gatedSources([]);
    const { user } = mount();
    await user.click(typeKey('Music'));
    const before = keys();
    release();

    await vi.waitFor(() =>
      expect(viewKey('Rows view').getAttribute('aria-disabled')).toBe('false'),
    );
    expect(viewKey('Map view').getAttribute('aria-disabled')).toBe('true');
    expect(viewKey('Map view').getAttribute('title')).toMatch(/listening history/);
    await user.click(viewKey('Map view'));
    expect(viewKey('Map view').getAttribute('aria-pressed')).toBe('false');
    expect(keys()).toEqual(before);
  });
});

const PAGE_CONTEXT = { csrfToken: 'csrf-1' } as PageContext;

describe('a section whose code is still loading', () => {
  const Never = lazy(() => new Promise<{ default: ComponentType }>(() => undefined));

  it.each([
    [true, 1],
    [false, 0],
  ])('with hasFilters %s shows %i eye', async (hasFilters, count) => {
    gatedSources([]);
    const sections = createDiscoverSectionRegistry();
    sections.register({
      filterId: 'all',
      id: 'slow',
      label: 'Slow page',
      icon: Library,
      order: 1,
      hasFilters,
      render: () => <Never />,
    });
    const { user } = mount({
      pageContext: PAGE_CONTEXT,
      sections,
      initialSection: 'slow',
    });

    const eyes = within(toolRow()).queryAllByRole('button', { name: /^Filters/ });
    expect(eyes).toHaveLength(count);
    if (hasFilters) {
      expect(keys().slice(-2)).toEqual(['Filters', 'Refresh discover feed']);
      await user.click(eyes[0] as HTMLElement);
      expect(
        within(screen.getByRole('dialog', { name: 'Filters' })).getByRole('status').textContent,
      ).toBe('Loading filters…');
    }
  });
});
