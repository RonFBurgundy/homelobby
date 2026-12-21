import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AdminFeatureItem, FeatureAccessUser } from '@homelobby/shared';
import { setFeatureAccess } from '../../services/featuresApi';
import { FeatureAccessList } from '../../settings/FeatureAccessSection';

function feature(id: string, over: Partial<AdminFeatureItem> = {}): AdminFeatureItem {
  return {
    id,
    label: `Label ${id}`,
    description: `About ${id}`,
    configured: true,
    enabled: true,
    ...over,
  };
}

function user(plexUserId: string, over: Partial<FeatureAccessUser> = {}): FeatureAccessUser {
  return {
    plexUserId,
    username: `user-${plexUserId}`,
    role: 'user',
    signedIn: true,
    deniedFeatureIds: [],
    ...over,
  };
}

const FEATURES: readonly AdminFeatureItem[] = [
  feature('movies_tv'),
  feature('music'),
  feature('books', { configured: false }),
];

const USERS: readonly FeatureAccessUser[] = [
  user('plex-1', { username: 'alice', role: 'admin', signedIn: true }),
  user('plex-2', { username: 'bob', role: 'user', signedIn: true, deniedFeatureIds: ['music'] }),
  user('plex-3', { username: 'carol', role: null, signedIn: false, deniedFeatureIds: ['movies_tv'] }),
];

function renderAccessList(
  users: readonly FeatureAccessUser[],
  selectedPlexUserId: string | null,
  features: readonly AdminFeatureItem[] = FEATURES,
): string {
  return renderToStaticMarkup(
    <FeatureAccessList
      users={users}
      features={features}
      selectedPlexUserId={selectedPlexUserId}
      onSelectUser={() => undefined}
      onToggle={() => undefined}
      pending={new Set()}
    />,
  );
}

describe('FeatureAccessList', () => {
  it('renders one user row per user with role chips, always-has-access for admins, and not-signed-in hint', () => {
    const html = renderAccessList(USERS, 'plex-2');
    expect(html).toContain('alice');
    expect(html).toContain('bob');
    expect(html).toContain('carol');
    expect(html).toContain('Admin');
    expect(html).toContain('User');
    expect(html).toContain('always has access');
    expect(html).toContain('Not signed in yet');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('aria-pressed="true"');
  });

  it('shows deny switches only for configured features and reflects deniedFeatureIds in aria-checked', () => {
    const html = renderAccessList(USERS, 'plex-2');
    expect(html.match(/role="switch"/g)).toHaveLength(2);
    expect(html).toContain('id="feature-deny-label-movies_tv"');
    expect(html).toContain('id="feature-deny-label-music"');
    expect(html).not.toContain('Label books');
    expect(html).toMatch(/aria-checked="false"[^>]*aria-labelledby="feature-deny-label-movies_tv"/);
    expect(html).toMatch(/aria-checked="true"[^>]*aria-labelledby="feature-deny-label-music"/);
  });

  it('keeps switches enabled for a not-yet-signed-in user with null role', () => {
    const html = renderAccessList(USERS, 'plex-3');
    const switches = html.match(/<button[^>]*role="switch"[^>]*>/g) ?? [];
    expect(switches).toHaveLength(2);
    for (const sw of switches) {
      expect(sw).not.toContain('disabled=""');
    }
    expect(html).toMatch(/aria-checked="true"[^>]*aria-labelledby="feature-deny-label-movies_tv"/);
    expect(html).toMatch(/aria-checked="false"[^>]*aria-labelledby="feature-deny-label-music"/);
  });

  it('disables all switches when an admin user is selected', () => {
    const html = renderAccessList(USERS, 'plex-1');
    const switches = html.match(/<button[^>]*role="switch"[^>]*>/g) ?? [];
    expect(switches).toHaveLength(2);
    for (const sw of switches) {
      expect(sw).toContain('disabled=""');
      expect(sw).toContain('aria-checked="false"');
    }
    expect(html).toContain('Admin — always has access');
  });

  it('renders an empty state when there are no users', () => {
    const html = renderAccessList([], null);
    expect(html).toContain('No users found.');
    expect(html.match(/role="switch"/g)).toBeNull();
  });
});

describe('featuresApi.setFeatureAccess', () => {
  it('URL-encodes plexUserId and parses the updated FeatureAccessUser list', async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe('/api/admin/feature-access/plex%3Acarol');
      expect(init?.method).toBe('PUT');
      expect(init?.body).toBe(JSON.stringify({ deniedFeatureIds: ['music'] }));
      return new Response(
        JSON.stringify({
          users: [
            {
              plexUserId: 'plex:carol',
              username: 'carol',
              role: null,
              signedIn: false,
              deniedFeatureIds: ['music'],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const result = await setFeatureAccess('plex:carol', ['music'], 'csrf-123', mockFetch);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(result).toEqual([
      {
        plexUserId: 'plex:carol',
        username: 'carol',
        role: null,
        signedIn: false,
        deniedFeatureIds: ['music'],
      },
    ]);
  });
});
