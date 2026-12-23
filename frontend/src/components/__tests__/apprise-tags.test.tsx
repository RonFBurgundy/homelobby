import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { LocalNotificationChannelItem, LocalNotificationSourceItem } from '@homelobby/shared';
import { AppriseTagList } from '../views/account/AppriseTagsSection';
import { toggleAppriseTag } from '../views/account/appriseTags';
import { ChannelToggles } from '../views/account/ChannelToggles';
import { channelPrefPatch } from '../views/account/channelToggles';
import { fetchAppriseSettings, updateAppriseTags } from '../../services';

describe('Apprise tag picker', () => {
  it('renders one labelled checkbox per allowed tag and marks admin-only ones', () => {
    const html = renderToStaticMarkup(
      <AppriseTagList
        tags={[
          { tag: 'family', adminOnly: false },
          { tag: 'ops', adminOnly: true },
        ]}
        selected={['family']}
        disabled={false}
        onToggle={vi.fn()}
      />,
    );
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
    expect(html).toContain('family');
    expect(html).toContain('(admins only)');
    expect(html.match(/checked=""/g)).toHaveLength(1);
  });

  it('toggles tags without duplicates', () => {
    expect(toggleAppriseTag(['a'], 'b', true)).toEqual(['a', 'b']);
    expect(toggleAppriseTag(['a', 'b'], 'a', true)).toEqual(['b', 'a']);
    expect(toggleAppriseTag(['a', 'b'], 'a', false)).toEqual(['b']);
  });

  it('adds a generic Apprise column through the channel registry shape, with no per-channel branch', () => {
    const channels: LocalNotificationChannelItem[] = [
      { id: 'apprise', label: 'Apprise', available: true, prefKey: 'notificationApprise' },
    ];
    const sources: LocalNotificationSourceItem[] = [
      { source: 'books', label: 'Books', emailDefault: false, emailEnabled: false, channels: { apprise: true } },
    ];
    const html = renderToStaticMarkup(
      <ChannelToggles
        heading="Channels"
        sources={sources}
        channels={channels}
        disabled={false}
        error={null}
        onToggle={vi.fn()}
      />,
    );
    expect(html).toContain('Apprise');
    expect(channelPrefPatch('notificationApprise', 'books', true)).toEqual({
      notificationApprise: { books: true },
    });
    expect(channelPrefPatch('notificationEmail', 'books', false)).toEqual({
      notificationEmail: { books: false },
    });
  });
});

describe('Apprise API helpers', () => {
  const body = { available: true, tags: [{ tag: 'family', adminOnly: false }], selected: ['family'] };
  const okJson = (): typeof fetch =>
    vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status: 200 }));

  it('reads settings and parses them', async () => {
    const f = okJson();
    await expect(fetchAppriseSettings(f)).resolves.toEqual(body);
    expect(vi.mocked(f).mock.calls[0]?.[0]).toBe('/api/account/notifications/apprise');
  });

  it('saves tags with the CSRF token and only a tag list', async () => {
    const f = okJson();
    await updateAppriseTags(['family'], 'csrf-1', f);
    const init = vi.mocked(f).mock.calls[0]?.[1];
    expect(init?.method).toBe('PUT');
    expect((init?.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-1');
    expect(JSON.parse(String(init?.body))).toEqual({ tags: ['family'] });
  });
});
