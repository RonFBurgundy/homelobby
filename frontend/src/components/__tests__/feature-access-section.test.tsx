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

function user(subject: string, over: Partial<FeatureAccessUser> = {}): FeatureAccessUser {
  return {
    subject,
    provider: subject.split(':')[0] ?? 'plex',
    username: `user-${subject}`,
    email: null,
    thumb: null,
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
  user('plex-1', {
    username: 'alice',
    email: 'alice@example.com',
    thumb: 'https://plex.tv/users/alice/avatar',
    role: 'admin',
    signedIn: true,
  }),
  user('plex-2', {
    username: 'bob',
    email: 'bob@example.com',
    thumb: null,
    role: 'user',
    signedIn: true,
    deniedFeatureIds: ['music'],
  }),
  user('plex-3', {
    username: 'carol',
    email: null,
    thumb: null,
    role: null,
    signedIn: false,
    deniedFeatureIds: ['movies_tv'],
  }),
];

function renderAccessList(
  users: readonly FeatureAccessUser[],
  selectedSubject: string | null,
  features: readonly AdminFeatureItem[] = FEATURES,
): string {
  return renderToStaticMarkup(
    <FeatureAccessList
      users={users}
      features={features}
      selectedSubject={selectedSubject}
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
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-expanded="true"');
  });

  it('renders the denied features inline inside the selected user row and shows prompt when none selected', () => {
    const htmlSelected = renderAccessList(USERS, 'plex-2');
    const panelStart = htmlSelected.indexOf('id="feature-access-panel-plex-2"');
    const carolStart = htmlSelected.indexOf('carol');
    expect(panelStart).toBeGreaterThan(-1);
    expect(panelStart).toBeLessThan(carolStart);
    expect(htmlSelected).toContain('Denied features for bob');
    expect(htmlSelected).not.toContain('Select a user to manage feature access.');

    const htmlNone = renderAccessList(USERS, null);
    expect(htmlNone).toContain('Select a user to manage feature access.');
    expect(htmlNone.match(/role="switch"/g)).toBeNull();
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

  it('renders lazy remote avatars, initial fallbacks when thumb is null, and emails beneath usernames', () => {
    const html = renderAccessList(USERS, 'plex-2');
    expect(html).toContain('src="https://plex.tv/users/alice/avatar"');
    expect(html).toContain('loading="lazy"');
    expect(html.match(/<img\b/g)).toHaveLength(1);
    expect(html).toContain('alice@example.com');
    expect(html).toContain('bob@example.com');
    // Fallback initials for bob and carol (thumb: null)
    expect(html).toContain('>B</div>');
    expect(html).toContain('>C</div>');
  });

  it('renders an empty state when there are no users', () => {
    const html = renderAccessList([], null);
    expect(html).toContain('No users found.');
    expect(html.match(/role="switch"/g)).toBeNull();
  });
});

describe('featuresApi.setFeatureAccess', () => {
  it('URL-encodes the subject and parses the updated FeatureAccessUser list', async () => {
    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe('/api/admin/feature-access/plex%3Acarol');
      expect(init?.method).toBe('PUT');
      expect(init?.body).toBe(JSON.stringify({ deniedFeatureIds: ['music'] }));
      return new Response(
        JSON.stringify({
          users: [
            {
              subject: 'plex:carol',
              provider: 'plex',
              username: 'carol',
              email: 'carol@example.com',
              thumb: 'https://plex.tv/users/carol/avatar',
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
        subject: 'plex:carol',
              provider: 'plex',
        username: 'carol',
        email: 'carol@example.com',
        thumb: 'https://plex.tv/users/carol/avatar',
        role: null,
        signedIn: false,
        deniedFeatureIds: ['music'],
      },
    ]);
  });
});
