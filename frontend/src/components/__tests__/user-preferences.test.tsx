import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_USER_PREFERENCES } from '@homelobby/shared';
import { PreferencesProvider, type UsePreferencesResult } from '../../hooks';
import { ArtCard, DensityProvider, ListRow, cardGridClass } from '../ui';
import { DisplayTab } from '../views/account/DisplayTab';
import { visibleServices } from '../views/ServicesView';

function prefs(overrides: Partial<UsePreferencesResult> = {}): UsePreferencesResult {
  return {
    preferences: DEFAULT_USER_PREFERENCES,
    loading: false,
    error: null,
    setDensity: vi.fn(),
    hideService: vi.fn(),
    unhideService: vi.fn(),
    ...overrides,
  };
}

describe('cardGridClass', () => {
  it('returns the literal class strings for every density and kind', () => {
    expect(cardGridClass('comfortable', 'poster')).toBe(
      'grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6',
    );
    expect(cardGridClass('compact', 'poster')).toBe(
      'grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-7 2xl:grid-cols-8',
    );
    expect(cardGridClass('comfortable', 'tile')).toBe(
      'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4',
    );
    expect(cardGridClass('compact', 'tile')).toBe(
      'grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5',
    );
  });
});

describe('density consumers', () => {
  it('ListRow is comfortable by default and compact inside a compact provider', () => {
    const base = renderToStaticMarkup(<ListRow title="Row" />);
    expect(base).toContain('gap-x-3 gap-y-1.5 p-3');
    const compact = renderToStaticMarkup(
      <DensityProvider density="compact">
        <ListRow title="Row" />
      </DensityProvider>,
    );
    expect(compact).toContain('gap-x-2 gap-y-1 p-2');
    expect(compact).not.toContain('p-3');
  });

  it('ArtCard info block tightens in compact', () => {
    const card = <ArtCard aspect="poster" imageUrl={null} imageAlt="" placeholderIcon={<svg />} title="T" />;
    expect(renderToStaticMarkup(card)).toContain('p-2.5');
    const compact = renderToStaticMarkup(<DensityProvider density="compact">{card}</DensityProvider>);
    expect(compact).toContain('p-1.5');
    expect(compact).not.toContain('p-2.5');
  });
});

describe('DisplayTab', () => {
  it('renders both density radios and the empty hidden-services text', () => {
    const html = renderToStaticMarkup(
      <PreferencesProvider value={prefs()}>
        <DisplayTab />
      </PreferencesProvider>,
    );
    expect(html).toContain('<legend');
    expect(html).toContain('Layout density');
    expect(html).toContain('Comfortable');
    expect(html).toContain('Compact');
    expect(html.match(/type="radio"/g)).toHaveLength(2);
    expect(html).toContain('You haven&#x27;t hidden any services.');
  });

  it('lists hidden services by name with an Unhide button and shows errors', () => {
    const html = renderToStaticMarkup(
      <PreferencesProvider
        value={prefs({
          preferences: { density: 'compact', hiddenServices: ['plex', 'mystery'], notificationEmail: {}, notificationWebhook: {}, notificationApprise: {}, appriseTags: [] },
          error: 'Failed to save preferences',
        })}
      >
        <DisplayTab serviceNames={new Map([['plex', 'Plex Media']])} />
      </PreferencesProvider>,
    );
    expect(html).toContain('Plex Media');
    expect(html).toContain('mystery');
    expect(html).toContain('aria-label="Unhide Plex Media"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('Failed to save preferences');
    expect(html).not.toContain('hidden any services');
  });
});

describe('visibleServices', () => {
  const services = [{ slug: 'a' }, { slug: 'b' }, { slug: 'c' }];
  it('filters hidden slugs unless showHidden is set', () => {
    expect(visibleServices(services, ['b'], false)).toEqual([{ slug: 'a' }, { slug: 'c' }]);
    expect(visibleServices(services, ['b'], true)).toEqual(services);
    expect(visibleServices(services, [], false)).toEqual(services);
  });
});
