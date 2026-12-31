import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AudiobooksView } from '../views/AudiobooksView';
import { DiscoverView } from '../views/DiscoverView';

describe('DiscoverView toolbar', () => {
  it('has no Customize key of its own: the All eye sits directly before Refresh', () => {
    const html = renderToStaticMarkup(
      <DiscoverView
        active={false}
        isAdmin={false}
        csrfToken={null}
        userId={null}
        onNavigate={() => undefined}
        availableFeatures={new Set()}
      />,
    );
    expect(html).not.toContain('Customize Discover rows');
    expect(html).not.toContain('lucide-sliders-horizontal');
    expect(html.indexOf('aria-label="Filters"')).toBeGreaterThan(-1);
    expect(html.indexOf('aria-label="Filters"')).toBeLessThan(
      html.indexOf('aria-label="Refresh discover feed"'),
    );
  });
});

describe('AudiobooksView', () => {
  it('does not render an always-visible collections strip until the eye is opened', () => {
    const html = renderToStaticMarkup(
      <AudiobooksView availableFeatures={new Set()} userId={null} />,
    );
    expect(html).not.toContain('Audiobook Collections and Series');
  });
});
