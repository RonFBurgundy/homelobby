import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Banner } from '@homelobby/shared';
import {
  BannerList,
  BannerStack,
  clearBannerCache,
  getCachedBanners,
  prefetchBanners,
} from '../BannerStack';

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

describe('BannerStack module-level cache', () => {
  afterEach(() => {
    clearBannerCache();
    vi.unstubAllGlobals();
  });

  it('renders cached banners synchronously on first paint after prefetchBanners', async () => {
    const active = banner({ id: 'announcement:9', title: 'Maintenance tonight' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ banners: [active] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    expect(getCachedBanners()).toBeNull();
    expect(renderToStaticMarkup(<BannerStack csrfToken="csrf-1" />)).toBe('');

    await prefetchBanners();
    expect(getCachedBanners()).toEqual([active]);

    const html = renderToStaticMarkup(<BannerStack csrfToken="csrf-1" />);
    expect(html).toContain('Maintenance tonight');
    expect(html).toContain('aria-label="Announcements"');
  });

  it('hydrates cached banners synchronously from localStorage on warm reload', () => {
    const active = banner({ id: 'announcement:12', title: 'Scheduled reboot' });
    const store = new Map<string, string>();
    store.set('homelobby:banners', JSON.stringify([active]));
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, value);
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
      },
    });

    expect(getCachedBanners()).toEqual([active]);
    const html = renderToStaticMarkup(<BannerStack csrfToken="csrf-1" />);
    expect(html).toContain('Scheduled reboot');
    expect(html).toContain('aria-label="Announcements"');
  });
});
