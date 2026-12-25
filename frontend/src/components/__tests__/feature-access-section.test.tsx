import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AdminFeatureItem, FeatureAccessUser } from '@homelobby/shared';
import { bulkSetFeatureAccess, setFeatureAccess } from '../../services/featuresApi';
import {
  DEFAULT_FEATURE_ACCESS_SKELETON_COUNT,
  FeatureAccessList,
  FeatureAccessSkeleton,
  bulkToastMessage,
  clampFeatureAccessSkeletonCount,
} from '../../settings/FeatureAccessSection';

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

  it('never renders an inline alert banner above the users list', () => {
    const html = renderAccessList(USERS, null);
    expect(html).not.toContain('role="alert"');
  });

  it('renders checkboxes only for non-admins and sticky bulk bar in selection mode', () => {
    const html = renderToStaticMarkup(
      <FeatureAccessList
        users={USERS}
        features={FEATURES}
        selectedSubject="plex-2"
        onSelectUser={() => undefined}
        onToggle={() => undefined}
        pending={new Set()}
        selecting
        selectedSubjects={new Set(['plex-2'])}
        selectedFeatureId="music"
      />,
    );

    expect(html).toContain('Select all');
    expect(html).toContain('aria-checked="mixed"');
    expect(html).not.toContain('name="select-user-plex-1"');
    expect(html).toContain('name="select-user-plex-2"');
    expect(html).toContain('name="select-user-plex-3"');
    expect(html).toContain('always has access');
    // Single-user expand panel stays closed during selection mode.
    expect(html).not.toContain('Denied features for bob');
    expect(html).not.toContain('aria-expanded=');
    // Sticky bulk bar with opaque background and list clearance padding.
    expect(html).toContain('pb-24 sm:pb-16');
    expect(html).toContain('sticky bottom-0');
    expect(html).toContain('bg-elevated');
    expect(html).not.toContain('bg-elevated/95');
    expect(html).not.toContain('backdrop-blur-sm');
    expect(html).toContain('1 selected');
    expect(html).toContain('name="bulk-feature"');
    expect(html).toContain('Label movies_tv');
    expect(html).toContain('Label music');
    expect(html).not.toContain('Label books');
    expect(html).toContain('>Allow<');
    expect(html).toContain('>Deny<');
    expect(html).toContain('>Done<');
  });
});

describe('clampFeatureAccessSkeletonCount & FeatureAccessSkeleton', () => {
  it('clamps stored counts to 1-50 and defaults invalid values to 6', () => {
    expect(clampFeatureAccessSkeletonCount(null)).toBe(DEFAULT_FEATURE_ACCESS_SKELETON_COUNT);
    expect(clampFeatureAccessSkeletonCount(undefined)).toBe(DEFAULT_FEATURE_ACCESS_SKELETON_COUNT);
    expect(clampFeatureAccessSkeletonCount('')).toBe(DEFAULT_FEATURE_ACCESS_SKELETON_COUNT);
    expect(clampFeatureAccessSkeletonCount('abc')).toBe(DEFAULT_FEATURE_ACCESS_SKELETON_COUNT);
    expect(clampFeatureAccessSkeletonCount(Number.NaN)).toBe(DEFAULT_FEATURE_ACCESS_SKELETON_COUNT);
    expect(clampFeatureAccessSkeletonCount(0)).toBe(1);
    expect(clampFeatureAccessSkeletonCount(-5)).toBe(1);
    expect(clampFeatureAccessSkeletonCount('12')).toBe(12);
    expect(clampFeatureAccessSkeletonCount(12.6)).toBe(13);
    expect(clampFeatureAccessSkeletonCount(99)).toBe(50);
  });

  it('renders the requested number of skeleton rows matching ListRow structure', () => {
    const html = renderToStaticMarkup(<FeatureAccessSkeleton count={4} />);
    expect(html).toContain('Select a user to manage feature access.');
    expect(html.match(/<li\b/g)).toHaveLength(4);
    expect(html.match(/h-9 w-9/g)).toHaveLength(4);
  });
});

describe('bulkToastMessage', () => {
  it('formats allow/deny counts and optional skipped admins summary', () => {
    expect(bulkToastMessage('Music', true, 4, [])).toBe('Denied Music for 4 people');
    expect(bulkToastMessage('Music', false, 4, [])).toBe('Allowed Music for 4 people');
    expect(bulkToastMessage('Music', true, 1, [])).toBe('Denied Music for 1 person');
    expect(bulkToastMessage('Music', true, 3, ['plex:1', 'plex:2'])).toBe(
      'Denied Music for 3 people (2 admins skipped)',
    );
    expect(bulkToastMessage('Movies & TV', false, 2, ['plex:1'])).toBe(
      'Allowed Movies & TV for 2 people (1 admin skipped)',
    );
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

describe('featuresApi.bulkSetFeatureAccess', () => {
  it('PUTs to /api/admin/feature-access/bulk and parses users and skipped', async () => {
    const payload = {
      users: [
        {
          subject: 'plex:bob',
          provider: 'plex',
          username: 'bob',
          email: null,
          thumb: null,
          role: 'user' as const,
          signedIn: true,
          deniedFeatureIds: ['music'],
        },
      ],
      skipped: ['plex:alice'],
    };
    const mockFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toBe('/api/admin/feature-access/bulk');
      expect(init?.method).toBe('PUT');
      expect(init?.body).toBe(
        JSON.stringify({ subjects: ['plex:alice', 'plex:bob'], featureId: 'music', denied: true }),
      );
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const result = await bulkSetFeatureAccess(
      { subjects: ['plex:alice', 'plex:bob'], featureId: 'music', denied: true },
      'csrf-123',
      mockFetch,
    );
    expect(result).toEqual(payload);
  });
});
