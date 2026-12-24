import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ServiceItem } from '@homelobby/shared';
import { ServiceCard, type ServiceCardProps } from '../ServiceCard';
import { launchLinkPreviewText } from '../launchLinkPreview';

function service(over: Partial<ServiceItem> = {}): ServiceItem {
  return {
    id: 1,
    slug: 'plex',
    name: 'Plex',
    description: 'Media server',
    category: 'media',
    categories: ['media'],
    launchUrl: 'https://plex.example.com',
    launchLinkUsersCanSee: true,
    actionLabel: 'Open',
    extraLinks: [],
    appLinks: [{ platform: 'ios', label: 'App Store', url: 'https://apps.apple.com/app/plex/id383457673' }],
    icon: 'tv',
    visibility: 'all_users',
    sortOrder: 0,
    enabled: true,
    ...over,
  };
}

function render(svc: ServiceItem, over: Partial<ServiceCardProps> = {}): string {
  return renderToStaticMarkup(
    <ServiceCard
      service={svc}
      isAdmin={false}
      isHidden={false}
      statusEntry={undefined}
      showStatus={false}
      viewerPlatform="ios"
      onHide={() => undefined}
      onUnhide={() => undefined}
      {...over}
    />,
  );
}

describe('ServiceCard launch link visibility', () => {
  it('renders no Open anchor when the link is hidden but keeps app links and the card', () => {
    const html = render(service({ launchUrl: null, launchLinkUsersCanSee: false }));
    expect(html).not.toContain('https://plex.example.com');
    expect(html).not.toContain('>Open<');
    expect(html).toContain('https://apps.apple.com/app/plex/id383457673');
    expect(html).toContain('Plex');
    expect(html).toContain('Media server');
    expect(html).not.toContain('LAN only');
  });

  it('shows the Open anchor and a LAN only chip to admins when users cannot see the link', () => {
    const html = render(service({ launchUrl: 'http://192.168.1.5:32400', launchLinkUsersCanSee: false }), {
      isAdmin: true,
    });
    expect(html).toContain('href="http://192.168.1.5:32400"');
    expect(html).toContain('LAN only');
    expect(html).toContain('Only admins see this link. Users see the card and its health.');
  });

  it('shows the Open anchor without a chip to a regular user with a public link', () => {
    const html = render(service());
    expect(html).toContain('href="https://plex.example.com"');
    expect(html).not.toContain('LAN only');
  });

  it('shows no chip to an admin when users can see the link', () => {
    expect(render(service(), { isAdmin: true })).not.toContain('LAN only');
  });

  it('renders a fake integration card through the same path with no per-integration branches', () => {
    const fake = service({
      id: 99,
      slug: 'fake-integration',
      name: 'Fake Integration',
      launchUrl: 'http://10.0.0.9:8080',
      launchLinkUsersCanSee: false,
      appLinks: [],
    });
    const asUser = render({ ...fake, launchUrl: null });
    expect(asUser).toContain('Fake Integration');
    expect(asUser).not.toContain('10.0.0.9');
    const asAdmin = render(fake, { isAdmin: true });
    expect(asAdmin).toContain('href="http://10.0.0.9:8080"');
    expect(asAdmin).toContain('LAN only');
  });
});

describe('launchLinkPreviewText', () => {
  const SEEN = 'Users will see this link.';
  const NOT_SEEN = "Users won't see this link; they still see the card, its health and app links.";

  it('hides LAN addresses in automatic mode and shows public ones', () => {
    expect(launchLinkPreviewText('auto', 'http://192.168.1.5:32400')).toBe(NOT_SEEN);
    expect(launchLinkPreviewText('auto', 'https://plex.example.com')).toBe(SEEN);
  });

  it('honours the explicit overrides', () => {
    expect(launchLinkPreviewText('shown', 'http://192.168.1.5:32400')).toBe(SEEN);
    expect(launchLinkPreviewText('hidden', 'https://plex.example.com')).toBe(NOT_SEEN);
  });
});
