import { isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import type { TasteMapWindow } from '@homelobby/shared';
import { TasteMapLegend } from '../TasteMapLegend';
import { setTasteMapWindow } from '../tasteMapWindowStore';

function renderLegend(window: TasteMapWindow): string {
  setTasteMapWindow(window);
  const el: ReactNode = <TasteMapLegend />;
  expect(isValidElement(el)).toBe(true);
  return renderToStaticMarkup(el);
}

describe('TasteMapLegend', () => {
  afterEach(() => {
    setTasteMapWindow('365d');
  });

  it('shows "to discover" on 30d and 365d windows', () => {
    for (const window of ['30d', '365d'] as const) {
      const html = renderLegend(window);
      expect(html).toContain('your music');
      expect(html).toContain('liked');
      expect(html).toContain('to discover');
    }
  });

  it('hides "to discover" on all (Lifetime) and time (Timeline) windows', () => {
    for (const window of ['all', 'time'] as const) {
      const html = renderLegend(window);
      expect(html).toContain('your music');
      expect(html).toContain('liked');
      expect(html).not.toContain('to discover');
    }
  });
});
