import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Banner } from '@homelobby/shared';
import { BannerList } from '../BannerStack';

function banner(over: Partial<Banner>): Banner {
  return {
    id: 'announcement:1',
    sourceId: 'announcement',
    severity: 'info',
    title: 'Title',
    body: 'Body text',
    startsAt: null,
    endsAt: null,
    dismissible: true,
    persistentDismiss: true,
    ...over,
  };
}

describe('BannerList', () => {
  it('renders nothing when there are no banners', () => {
    expect(renderToStaticMarkup(<BannerList banners={[]} onDismiss={vi.fn()} />)).toBe('');
  });

  it('tints each severity differently and marks critical as an alert', () => {
    const html = renderToStaticMarkup(
      <BannerList
        onDismiss={vi.fn()}
        banners={[
          banner({ id: 'a', severity: 'critical', title: 'Crit' }),
          banner({ id: 'b', severity: 'warning', title: 'Warn' }),
          banner({ id: 'c', severity: 'info', title: 'Note' }),
        ]}
      />,
    );
    expect(html).toContain('data-severity="critical"');
    expect(html).toContain('data-severity="warning"');
    expect(html).toContain('data-severity="info"');
    expect(html).toContain('text-status-error');
    expect(html).toContain('text-amber');
    expect(html).toContain('text-status-info');
    expect(html.match(/role="alert"/g)).toHaveLength(1);
  });

  it('shows a dismiss button only for dismissible banners', () => {
    const html = renderToStaticMarkup(
      <BannerList
        onDismiss={vi.fn()}
        banners={[banner({ id: 'a', title: 'Can go' }), banner({ id: 'b', title: 'Stays', dismissible: false })]}
      />,
    );
    expect(html).toContain('aria-label="Dismiss: Can go"');
    expect(html).not.toContain('Dismiss: Stays');
  });

  it('renders markup in a title or body as escaped text', () => {
    const html = renderToStaticMarkup(
      <BannerList
        onDismiss={vi.fn()}
        banners={[banner({ title: '<img src=x onerror=1>', body: '<script>alert(1)</script>' })]}
      />,
    );
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;img src=x onerror=1&gt;');
  });
});
