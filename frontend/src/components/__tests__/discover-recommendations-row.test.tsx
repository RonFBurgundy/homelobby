import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { RecommendationItem } from '@homelobby/shared';
import {
  buildRecommendationsRows,
  recommendationsRowTitle,
  RECOMMENDATIONS_ROW_KEY,
  type RecommendationsRowData,
} from '../../discover/providers';
import { DEFAULT_DISCOVER_PROVIDERS } from '../../discover/defaultProviders';

function item(id: number, title: string, becauseOf: string | null): RecommendationItem {
  return {
    id,
    mediaType: 'movie',
    title,
    overview: '',
    releaseDate: '2020-01-01',
    posterUrl: null,
    voteAverage: 7.5,
    status: 'unknown',
    becauseOf: becauseOf === null ? null : { title: becauseOf },
  };
}

const data: RecommendationsRowData = {
  configured: true,
  items: [item(11, 'Blade Runner 2049', 'Alien'), item(12, 'Dune', 'Alien')],
  seeds: [{ title: 'Alien' }, { title: 'Heat' }],
};

describe('recommendations Discover row', () => {
  it('renders one poster card per item under a title that names the top seed', () => {
    const entries = buildRecommendationsRows(data, { openSeerrDetail: vi.fn() });
    expect(entries).toHaveLength(1);
    const entry = entries[0];
    expect(entry?.key).toBe(RECOMMENDATIONS_ROW_KEY);
    expect(entry?.title).toBe('Because you watched Alien');
    const html = renderToStaticMarkup(entry?.render(false, vi.fn()) ?? <div />);
    expect(html).toContain('Because you watched Alien');
    expect(html).toContain('Blade Runner 2049');
    expect(html).toContain('Dune');
  });

  it('is hidden when not configured or when there are no items', () => {
    const open = { openSeerrDetail: vi.fn() };
    expect(buildRecommendationsRows({ ...data, configured: false }, open)).toEqual([]);
    expect(buildRecommendationsRows({ ...data, items: [] }, open)).toEqual([]);
  });

  it('falls back to a generic title when no seed is named', () => {
    expect(recommendationsRowTitle([])).toBe('Recommended for you');
  });

  it('is registered as a built-in provider gated on the movies/TV feature', () => {
    const provider = DEFAULT_DISCOVER_PROVIDERS.find((p) => p.id === 'recommendations');
    expect(provider?.requiresAnyFeature).toEqual(['movies_tv']);
  });
});
