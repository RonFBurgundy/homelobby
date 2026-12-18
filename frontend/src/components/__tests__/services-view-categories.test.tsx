import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ServiceItem } from '@homelobby/shared';

const state: { services: Array<Pick<ServiceItem, 'categories'> & Record<string, unknown>> } = {
  services: [],
};

vi.mock('../../hooks', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useServices: () => ({ services: state.services, loading: false, error: null }),
  };
});

import { ServicesView, availableCategoryFilters, resolveActiveCategory } from '../views/ServicesView';

function card(slug: string, categories: ServiceItem['categories']): Record<string, unknown> & Pick<ServiceItem, 'categories'> {
  return {
    id: slug.length,
    slug,
    name: slug,
    description: '',
    actionLabel: 'Open',
    launchUrl: 'https://example.test',
    icon: 'globe',
    extraLinks: [],
    categories,
  };
}

describe('availableCategoryFilters', () => {
  it('offers nothing for fewer than two used categories', () => {
    expect(availableCategoryFilters([])).toEqual([]);
    expect(availableCategoryFilters([card('plex', ['media'])])).toEqual([]);
    expect(availableCategoryFilters([card('a', ['media']), card('b', ['media'])])).toEqual([]);
  });

  it('offers All plus used categories in canonical order', () => {
    const filters = availableCategoryFilters([
      card('a', ['utilities']),
      card('b', ['media', 'music']),
    ]);
    expect(filters.map((f) => f.id)).toEqual(['all', 'media', 'music', 'utilities']);
  });

  it('falls back to All when the selected category is no longer offered', () => {
    const before = availableCategoryFilters([card('a', ['media']), card('b', ['music'])]);
    expect(resolveActiveCategory('music', before)).toBe('music');
    const after = availableCategoryFilters([card('a', ['media'])]);
    expect(resolveActiveCategory('music', after)).toBe('all');
    expect(resolveActiveCategory('all', after)).toBe('all');
  });
});

describe('ServicesView category toolbar', () => {
  it('renders no category group for a single-category launchpad', () => {
    state.services = [card('plex', ['media'])];
    const html = renderToStaticMarkup(<ServicesView isAdmin={false} csrfToken={null} userId={1} />);
    expect(html).toContain('Filter services');
    expect(html).not.toContain('aria-label="Service categories"');
    expect(html).not.toContain('>Books<');
  });

  it('renders only used categories when several are in use', () => {
    state.services = [card('plex', ['media']), card('lidarr', ['music'])];
    const html = renderToStaticMarkup(<ServicesView isAdmin={false} csrfToken={null} userId={1} />);
    expect(html).toContain('aria-label="Service categories"');
    expect(html).toContain('<span>Music</span>');
    expect(html).not.toContain('<span>Books</span>');
  });
});
