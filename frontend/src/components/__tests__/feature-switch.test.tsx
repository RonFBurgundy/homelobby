import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FeatureSwitch } from '../../settings/FeaturesSection';

describe('FeatureSwitch', () => {
  it('renders role="switch" with aria-checked, aria-labelledby, and tactile track/knob when checked', () => {
    const html = renderToStaticMarkup(
      <FeatureSwitch
        labelId="feature-label-1"
        checked={true}
        disabled={false}
        busy={false}
        onChange={() => {}}
      />,
    );

    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('aria-labelledby="feature-label-1"');
    expect(html).not.toContain('disabled=""');
    expect(html).toContain('rounded-[4px]');
    expect(html).toContain('bg-elevated');
    expect(html).toContain('rounded-[3px]');
    expect(html).toContain('bg-amber');
    expect(html).toContain('shadow-led-amber-soft');
  });

  it('renders unchecked state with muted knob and no amber LED glow', () => {
    const html = renderToStaticMarkup(
      <FeatureSwitch
        labelId="feature-label-2"
        checked={false}
        disabled={false}
        busy={false}
        onChange={() => {}}
      />,
    );

    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('bg-ink-muted');
    expect(html).not.toContain('shadow-led-amber-soft');
  });

  it('renders disabled attribute and aria-busy when busy', () => {
    const html = renderToStaticMarkup(
      <FeatureSwitch
        labelId="feature-label-3"
        checked={false}
        disabled={true}
        busy={true}
        onChange={() => {}}
      />,
    );

    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('disabled:opacity-50');
  });
});

describe('TrackseerrRequestsPanel sticky toolbar structure', () => {
  it('pins ViewToolbar in a shrink-0 wrapper above an overflow-y-auto scroll region', () => {
    const panelUrl = new URL('../views/requests/TrackseerrRequestsPanel.tsx', import.meta.url);
    const source = readFileSync(panelUrl, 'utf8');

    expect(source).toContain('flex h-full min-h-0 flex-col');
    expect(source).toContain('shrink-0 pb-4');
    expect(source).toContain('min-h-0 flex-1 space-y-4 overflow-y-auto');
  });
});
