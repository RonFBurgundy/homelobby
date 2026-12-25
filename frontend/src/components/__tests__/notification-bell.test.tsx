import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalNotificationItem, LocalNotificationSourceItem } from '@homelobby/shared';
import * as services from '../../services';
import { MarkAllReadButton, applyMarkAllRead } from '../layout/NotificationBell';
import {
  TRACKSEERR_ADAPTER_ID,
  classifyLink,
  createDefaultInboxRegistry,
  createInboxRegistry,
  filterInboxRegistry,
  makeItemKey,
  mergeInbox,
  mergeSettled,
  routeAction,
  sumSettledUnread,
  sumUnread,
  toUnifiedLocalItem,
  toUnifiedTrackseerrItem,
  type InboxAdapter,
  type UnifiedInboxItem,
} from '../../notifications';
import { EmailSourceToggles, applyEmailToggle } from '../views/account/EmailNotificationsSection';

vi.mock('../../services', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    fetchTrackseerrNotificationInbox: vi.fn(async () => ({ configured: true, items: [] })),
    fetchTrackseerrUnreadCount: vi.fn(async () => ({ configured: true, unread: 3 })),
    fetchLocalNotificationInbox: vi.fn(async () => ({ items: [], unread: 0 })),
    fetchLocalNotificationUnreadCount: vi.fn(async () => ({ unread: 1 })),
  };
});

function item(adapterId: string, itemId: string, createdAt: string, read = false): UnifiedInboxItem {
  return {
    key: makeItemKey(adapterId, itemId),
    adapterId,
    itemId,
    sourceLabel: adapterId,
    title: `t${itemId}`,
    body: 'b',
    link: null,
    createdAt,
    read,
  };
}

function fakeAdapter(id: string, items: UnifiedInboxItem[], unread = 0): InboxAdapter {
  return {
    id,
    label: id.toUpperCase(),
    fetchItems: vi.fn(async () => items),
    fetchUnread: vi.fn(async () => unread),
    markRead: vi.fn(async () => undefined),
    markAllRead: vi.fn(async () => undefined),
  };
}

describe('mergeInbox', () => {
  it('orders newest first across adapters and keeps keys unique per adapter', () => {
    const merged = mergeInbox([
      [item('a', '1', '2026-01-01T00:00:00Z'), item('a', '2', '2026-03-01T00:00:00Z')],
      [item('b', '1', '2026-02-01T00:00:00Z')],
    ]);
    expect(merged.map((i) => i.key)).toEqual(['a:2', 'b:1', 'a:1']);
  });

  it('is stable for equal timestamps and sinks invalid dates', () => {
    const merged = mergeInbox([
      [item('a', '1', '2026-01-01T00:00:00Z'), item('a', '2', 'garbage')],
      [item('b', '1', '2026-01-01T00:00:00Z')],
    ]);
    expect(merged.map((i) => i.key)).toEqual(['a:1', 'b:1', 'a:2']);
  });
});

describe('sumUnread', () => {
  it('sums counts and ignores negatives and NaN', () => {
    expect(sumUnread([2, 3, -4, Number.NaN])).toBe(5);
    expect(sumUnread([])).toBe(0);
  });

  it('ignores rejected adapters', () => {
    expect(
      sumSettledUnread([
        { status: 'fulfilled', value: 4 },
        { status: 'rejected', reason: new Error('x') },
      ]),
    ).toBe(4);
  });
});

describe('routeAction', () => {
  it('resolves the owning adapter and the local item id', () => {
    const a = fakeAdapter('homelobby', []);
    const b = fakeAdapter('trackseerr', []);
    const registry = createInboxRegistry([a, b]);
    expect(routeAction(registry, 'trackseerr:abc:def')).toEqual({ adapter: b, itemId: 'abc:def' });
    expect(routeAction(registry, 'homelobby:7')?.adapter).toBe(a);
  });

  it('returns null for unknown adapters and malformed keys', () => {
    const registry = createInboxRegistry([fakeAdapter('a', [])]);
    expect(routeAction(registry, 'zzz:1')).toBeNull();
    expect(routeAction(registry, 'nocolon')).toBeNull();
    expect(routeAction(registry, 'a:')).toBeNull();
  });
});

describe('registry', () => {
  it('shows a third adapter in the merged list with no core edits', async () => {
    const registry = createInboxRegistry([
      fakeAdapter('homelobby', [item('homelobby', '1', '2026-01-01T00:00:00Z')]),
      fakeAdapter('trackseerr', [item('trackseerr', 'x', '2026-01-02T00:00:00Z')]),
    ]);
    registry.register(fakeAdapter('plugin', [item('plugin', 'p', '2026-01-03T00:00:00Z')], 2));
    const adapters = registry.list();
    const results = await Promise.allSettled(adapters.map((a) => a.fetchItems()));
    expect(mergeSettled(adapters, results).items.map((i) => i.key)).toEqual([
      'plugin:p',
      'trackseerr:x',
      'homelobby:1',
    ]);
  });

  it('rejects duplicate and colon-containing ids', () => {
    const registry = createInboxRegistry([fakeAdapter('a', [])]);
    expect(() => registry.register(fakeAdapter('a', []))).toThrow();
    expect(() => registry.register(fakeAdapter('b:c', []))).toThrow();
  });
});

describe('mergeSettled', () => {
  it('keeps healthy adapters and reports failed labels', async () => {
    const bad: InboxAdapter = {
      ...fakeAdapter('bad', []),
      fetchItems: async () => {
        throw new Error('down');
      },
    };
    const good = fakeAdapter('good', [item('good', '1', '2026-01-01T00:00:00Z')]);
    const adapters = [bad, good];
    const results = await Promise.allSettled(adapters.map((a) => a.fetchItems()));
    const merged = mergeSettled(adapters, results);
    expect(merged.items.map((i) => i.key)).toEqual(['good:1']);
    expect(merged.failed).toEqual(['BAD']);
  });
});

describe('classifyLink', () => {
  it('distinguishes hash, external and unusable links', () => {
    expect(classifyLink('#/books')).toEqual({ kind: 'hash', hash: '#/books' });
    expect(classifyLink('https://x.test/a')).toEqual({ kind: 'external', url: 'https://x.test/a' });
    expect(classifyLink('javascript:alert(1)')).toEqual({ kind: 'none' });
    expect(classifyLink(null)).toEqual({ kind: 'none' });
  });
});

describe('adapter mapping', () => {
  it('maps local and TrackSeerr items to unified keys', () => {
    const local: LocalNotificationItem = {
      id: 7,
      source: 'books',
      sourceLabel: 'Books',
      kind: 'k',
      title: 'Ready',
      body: 'Dune',
      link: '#/books',
      createdAt: '2026-01-01T00:00:00Z',
      readAt: null,
    };
    expect(toUnifiedLocalItem(local)).toMatchObject({
      key: 'homelobby:7',
      sourceLabel: 'Books',
      read: false,
    });
    expect(
      toUnifiedTrackseerrItem({
        id: 'abc',
        event: 'e',
        title: 'T',
        message: 'M',
        link: null,
        createdAt: '2026-01-01T00:00:00Z',
        readAt: '2026-01-02T00:00:00Z',
      }),
    ).toMatchObject({ key: 'trackseerr:abc', body: 'M', read: true, sourceLabel: 'TrackSeerr' });
  });
});

describe('EmailSourceToggles', () => {
  const sources: LocalNotificationSourceItem[] = [
    { source: 'books', label: 'Book availability', emailDefault: true, emailEnabled: true },
    { source: 'other', label: 'Other thing', emailDefault: false, emailEnabled: false },
  ];

  it('renders one labelled switch per source', () => {
    const html = renderToStaticMarkup(
      <EmailSourceToggles
        sources={sources}
        emailAvailable
        disabled={false}
        error={null}
        onToggle={() => undefined}
      />,
    );
    expect(html.match(/role="switch"/g)).toHaveLength(2);
    expect(html).toContain('Book availability');
    expect(html).toContain('name="notification-email-other"');
    expect(html.match(/<label/g)).toHaveLength(2);
    expect(html).not.toContain('disabled=""');
  });

  it('disables toggles and shows a note when email is unavailable', () => {
    const html = renderToStaticMarkup(
      <EmailSourceToggles
        sources={sources}
        emailAvailable={false}
        disabled={false}
        error={null}
        onToggle={() => undefined}
      />,
    );
    expect(html.match(/disabled=""/g)).toHaveLength(2);
    expect(html).toContain('Email is not configured');
  });

  it('renders nothing when no sources are registered', () => {
    const html = renderToStaticMarkup(
      <EmailSourceToggles
        sources={[]}
        emailAvailable
        disabled={false}
        error={null}
        onToggle={() => undefined}
      />,
    );
    expect(html).toBe('');
  });

  it('applyEmailToggle changes only the targeted source', () => {
    const next = applyEmailToggle(sources, 'other', true);
    expect(next.map((s) => s.emailEnabled)).toEqual([true, true]);
    expect(sources[1]?.emailEnabled).toBe(false);
  });
});

describe('inbox adapters and feature requirements', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps the TrackSeerr inbox out of the list until music is available', () => {
    const registry = createDefaultInboxRegistry(() => 'csrf');
    expect(registry.list(new Set<string>()).map((a) => a.id)).toEqual(['homelobby']);
    expect(registry.list(new Set(['music'])).map((a) => a.id)).toEqual(['homelobby', TRACKSEERR_ADAPTER_ID]);
    // No set means no filtering, for callers that do not know about features.
    expect(registry.list()).toHaveLength(2);
  });

  it('never calls the TrackSeerr inbox or unread count when music is not available', async () => {
    const filtered = filterInboxRegistry(createDefaultInboxRegistry(() => 'csrf'), new Set<string>());
    await Promise.all(filtered.list().map((a) => a.fetchUnread()));
    await Promise.all(filtered.list().map((a) => a.fetchItems()));
    expect(services.fetchTrackseerrUnreadCount).not.toHaveBeenCalled();
    expect(services.fetchTrackseerrNotificationInbox).not.toHaveBeenCalled();
    expect(services.fetchLocalNotificationUnreadCount).toHaveBeenCalledTimes(1);
    expect(filtered.get(TRACKSEERR_ADAPTER_ID)).toBeUndefined();
  });

  it('polls the TrackSeerr inbox once music is available', async () => {
    const filtered = filterInboxRegistry(createDefaultInboxRegistry(() => 'csrf'), new Set(['music']));
    const unread = await Promise.all(filtered.list().map((a) => a.fetchUnread()));
    expect(services.fetchTrackseerrUnreadCount).toHaveBeenCalledTimes(1);
    expect(unread).toContain(3);
  });

  it('shows a fake second integration only while its feature is available', async () => {
    const comics: InboxAdapter = {
      ...fakeAdapter('comics', [item('comics', '1', '2026-01-01T00:00:00Z')], 2),
      requiresAnyFeature: ['comics'],
    };
    const base = createInboxRegistry([fakeAdapter('plain', []), comics]);
    const off = filterInboxRegistry(base, new Set<string>());
    const on = filterInboxRegistry(base, new Set(['comics']));
    expect(off.list().map((a) => a.id)).toEqual(['plain']);
    expect(on.list().map((a) => a.id)).toEqual(['plain', 'comics']);
    await Promise.allSettled(off.list().map((a) => a.fetchUnread()));
    expect(comics.fetchUnread).not.toHaveBeenCalled();
    await Promise.allSettled(on.list().map((a) => a.fetchUnread()));
    expect(comics.fetchUnread).toHaveBeenCalledTimes(1);
    expect(routeAction(off, 'comics:1')).toBeNull();
    expect(routeAction(on, 'comics:1')?.adapter.id).toBe('comics');
  });
});

describe('MarkAllReadButton', () => {
  it('renders disabled when unread is 0', () => {
    const html = renderToStaticMarkup(
      <MarkAllReadButton
        mutating={false}
        csrfToken="csrf-token"
        unread={0}
        onClick={() => undefined}
      />,
    );
    expect(html).toContain('Mark all read');
    expect(html).toContain('disabled=""');
  });

  it('renders enabled when unread is greater than 0', () => {
    const html = renderToStaticMarkup(
      <MarkAllReadButton
        mutating={false}
        csrfToken="csrf-token"
        unread={2}
        onClick={() => undefined}
      />,
    );
    expect(html).toContain('Mark all read');
    expect(html).not.toContain('disabled=""');
  });
});

describe('applyMarkAllRead', () => {
  it('marks only items from succeeded adapters as read in place', () => {
    const list = [
      item('homelobby', '1', '2026-01-01T00:00:00Z', false),
      item('trackseerr', '2', '2026-01-02T00:00:00Z', false),
    ];
    const next = applyMarkAllRead(list, new Set(['homelobby']));
    expect(next.map((i) => i.read)).toEqual([true, false]);
    expect(list[0]?.read).toBe(false);
  });
});
