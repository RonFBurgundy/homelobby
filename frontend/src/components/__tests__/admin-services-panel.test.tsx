import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AdminServiceItem } from '@homelobby/shared';
import { AdminServicesPanel } from '../views/AdminServicesPanel';

function makeService(overrides: Partial<AdminServiceItem> = {}): AdminServiceItem {
  return {
    id: 1,
    slug: 'plex',
    name: 'Plex Media Server',
    description: 'Stream movies and shows',
    category: 'media',
    categories: ['media', 'music'],
    launchUrl: 'https://plex.homelobby.example.com/web/index.html',
    launchLinkUsersCanSee: true,
    launchLinkVisibility: 'auto',
    actionLabel: 'Open',
    extraLinks: [],
    appLinks: [],
    icon: 'tv',
    visibility: 'all_users',
    sortOrder: 10,
    enabled: true,
    healthProbeUrl: null,
    allowedSubjects: [],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

const noopHandlers = {
  onCreate: vi.fn(async () => makeService()),
  onUpdate: vi.fn(async () => makeService()),
  onDelete: vi.fn(async () => undefined),
  onSyncFromEnv: vi.fn(async () => ({ created: [], skippedSlugs: [] })),
};

describe('AdminServicesPanel calm list', () => {
  it('renders a skeleton reserving height during initial load instead of a text line', () => {
    const html = renderToStaticMarkup(
      <AdminServicesPanel services={[]} loading error={null} mutating={false} {...noopHandlers} />,
    );
    expect(html).toContain('aria-label="Loading services"');
    expect(html).toContain('animate-pulse');
    expect(html).not.toContain('Loading services…');
  });

  it('keeps initial load errors inline when the list failed to load', () => {
    const html = renderToStaticMarkup(
      <AdminServicesPanel
        services={[]}
        loading={false}
        error="Database unavailable"
        mutating={false}
        {...noopHandlers}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('Database unavailable');
  });

  it('renders no top alert banner when services are loaded and keeps header actions visible', () => {
    const html = renderToStaticMarkup(
      <AdminServicesPanel
        services={[makeService()]}
        loading={false}
        error="Stale mutation error"
        mutating={false}
        {...noopHandlers}
      />,
    );
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('role="status"');
    expect(html).toContain('Sync from Env');
    expect(html).toContain('Add service');
    // Modal is closed by default so form fields are not injected above the list.
    expect(html).not.toContain('New service');
  });

  it('renders compact mobile rows with inline-wrapped chips, full-line truncated URL, and ToolButtons', () => {
    const url = 'https://plex.homelobby.example.com/web/index.html';
    const html = renderToStaticMarkup(
      <AdminServicesPanel
        services={[makeService({ launchUrl: url })]}
        loading={false}
        error={null}
        mutating={false}
        {...noopHandlers}
      />,
    );
    expect(html).toContain('flex-wrap items-center gap-1');
    expect(html).toContain(`title="${url}"`);
    expect(html).toContain('aria-label="Edit Plex Media Server"');
    expect(html).toContain('aria-label="Delete Plex Media Server"');
    expect(html).toContain('<span class="hidden sm:inline">Edit</span>');
    expect(html).toContain('<span class="hidden sm:inline">Delete</span>');
  });
});
