import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AccountSummaryResponse } from '@homelobby/shared';
import { ProfileTab } from '../views/account/ProfileTab';

function buildSummary(): AccountSummaryResponse {
  return {
    user: {
      id: 1,
      plexId: 'plex-1',
      username: 'alice',
      email: 'alice@example.com',
      thumb: null,
      role: 'user',
    },
    integrations: {},
    quotas: [
      {
        integration: 'seerr',
        label: 'Movies & TV',
        source: 'native',
        icon: 'film',
        buckets: [
          {
            kind: 'movie',
            label: 'Movies Quota',
            bucket: { limit: 10, days: 7, used: 3, remaining: 7, restricted: false },
          },
          {
            kind: 'tv',
            label: 'TV Series Quota',
            bucket: { limit: null, days: 7, used: 2, remaining: null, restricted: false },
          },
        ],
      },
    ],
  };
}

describe('ProfileTab quota cards', () => {
  it('renders used / limit and Unlimited buckets', () => {
    const html = renderToStaticMarkup(<ProfileTab summary={buildSummary()} />);
    expect(html).toContain('3 / 10');
    expect(html).toContain('Unlimited');
    expect(html).toContain('3 of 10 used in the last 7 days');
    expect(html).toContain('No request cap on your account.');
  });

  it('renders native groups with notes', () => {
    const summary = buildSummary();
    const html = renderToStaticMarkup(
      <ProfileTab
        summary={{
          ...summary,
          quotas: [
            {
              integration: 'trackseerr',
              label: 'Music',
              source: 'native',
              buckets: [
                {
                  kind: 'tracks',
                  label: 'Tracks',
                  note: 'Auto-approved',
                  bucket: { limit: 50, days: 30, used: 12, remaining: 38, restricted: false },
                },
                {
                  kind: 'albums',
                  label: 'Albums',
                  note: 'Needs approval',
                  bucket: { limit: null, days: 30, used: 4, remaining: null, restricted: false },
                },
              ],
            },
          ],
        }}
      />,
    );
    expect(html).toContain('Music Quotas');
    expect(html).toContain('12 / 50 30d');
    expect(html).toContain('Auto-approved');
    expect(html).toContain('Needs approval');
    expect(html).not.toContain('Movies Quota');
  });

  it('renders quota groups generically for any integration', () => {
    const summary = buildSummary();
    const html = renderToStaticMarkup(
      <ProfileTab
        summary={{
          ...summary,
          quotas: [
            {
              integration: 'books',
              label: 'Books',
              source: 'local',
              buckets: [
                {
                  kind: 'ebook',
                  label: 'Ebooks',
                  bucket: { limit: 5, days: 7, used: 5, remaining: 0, restricted: true },
                },
                {
                  kind: 'audiobook',
                  label: 'Audiobooks',
                  bucket: { limit: null, days: 7, used: 1, remaining: null, restricted: false },
                },
              ],
            },
            {
              integration: 'comics',
              label: 'Comics',
              source: 'local',
              buckets: [
                {
                  kind: 'issue',
                  label: 'Issues',
                  bucket: { limit: 3, days: 30, used: 1, remaining: 2, restricted: false },
                },
              ],
            },
          ],
        }}
      />,
    );
    expect(html).toContain('Books Quotas');
    expect(html).toContain('5 / 5 7d');
    expect(html).toContain('Audiobooks');
    expect(html).toContain('Comics Quotas');
    expect(html).toContain('1 / 3 30d');
  });

  it('renders no local quota section when none are registered', () => {
    const html = renderToStaticMarkup(<ProfileTab summary={buildSummary()} />);
    expect(html).not.toContain('Books Quotas');
  });

  it('draws each group heading with the icon the server sent, and a gauge when it sent none', () => {
    const summary = buildSummary();
    const bucket = { limit: 1, days: 7, used: 0, remaining: 1, restricted: false };
    const group = (integration: string, icon?: 'music' | 'book' | 'film') => ({
      integration,
      label: integration,
      source: 'native' as const,
      ...(icon ? { icon } : {}),
      buckets: [{ kind: 'custom', label: 'Custom', bucket }],
    });
    const heading = (html: string, label: string): string =>
      html.match(new RegExp(`<h2[^>]*>(?:(?!</h2>).)*${label} Quotas`))?.[0] ?? '';
    const html = renderToStaticMarkup(
      <ProfileTab
        summary={{
          ...summary,
          quotas: [group('alpha', 'music'), group('beta', 'book'), group('gamma')],
        }}
      />,
    );
    expect(heading(html, 'alpha')).toContain('lucide-music');
    expect(heading(html, 'beta')).toContain('lucide-book-open');
    expect(heading(html, 'gamma')).toContain('lucide-gauge');
  });
});
