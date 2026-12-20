import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AdminFeatureItem, FeatureAccessUser } from '@homelobby/shared';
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

function user(id: number, over: Partial<FeatureAccessUser> = {}): FeatureAccessUser {
  return {
    id,
    username: `user-${id}`,
    role: 'user',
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
  user(1, { username: 'alice', role: 'admin' }),
  user(2, { username: 'bob', role: 'user', deniedFeatureIds: ['music'] }),
];

function renderAccessList(
  users: readonly FeatureAccessUser[],
  selectedUserId: number | null,
  features: readonly AdminFeatureItem[] = FEATURES,
): string {
  return renderToStaticMarkup(
    <FeatureAccessList
      users={users}
      features={features}
      selectedUserId={selectedUserId}
      onSelectUser={() => undefined}
      onToggle={() => undefined}
      pending={new Set()}
    />,
  );
}

describe('FeatureAccessList', () => {
  it('renders one user row per user with role chips and always-has-access chip for admins', () => {
    const html = renderAccessList(USERS, 2);
    expect(html).toContain('alice');
    expect(html).toContain('bob');
    expect(html).toContain('Admin');
    expect(html).toContain('User');
    expect(html).toContain('always has access');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('aria-pressed="true"');
  });

  it('shows deny switches only for configured features and reflects deniedFeatureIds in aria-checked', () => {
    const html = renderAccessList(USERS, 2);
    expect(html.match(/role="switch"/g)).toHaveLength(2);
    expect(html).toContain('id="feature-deny-label-movies_tv"');
    expect(html).toContain('id="feature-deny-label-music"');
    expect(html).not.toContain('Label books');
    expect(html).toMatch(/aria-checked="false"[^>]*aria-labelledby="feature-deny-label-movies_tv"/);
    expect(html).toMatch(/aria-checked="true"[^>]*aria-labelledby="feature-deny-label-music"/);
  });

  it('disables all switches when an admin user is selected', () => {
    const html = renderAccessList(USERS, 1);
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
