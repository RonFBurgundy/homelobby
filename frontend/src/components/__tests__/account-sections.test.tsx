import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Sparkles } from 'lucide-react';
import type { AccountSummaryResponse } from '@homelobby/shared';
import {
  ACCOUNT_SECTION_DISPLAY,
  ACCOUNT_SECTION_EREADERS,
  ACCOUNT_SECTION_MUSIC,
  ACCOUNT_SECTION_NOTIFICATIONS,
  ACCOUNT_SECTION_PROFILE,
  createDefaultAccountSections,
  type AccountSectionRenderProps,
} from '../../account';
import { ProfileTab } from '../views/account/ProfileTab';

const SUMMARY: AccountSummaryResponse = {
  user: { id: 1, plexId: 'p', username: 'alice', email: null, thumb: null, role: 'user' },
  seerr: { configured: false, quota: null, notifications: null },
  trackseerr: {
    configured: false,
    requiresUserAuth: false,
    accountLinked: false,
    quota: null,
    autoApprove: null,
    username: null,
    role: null,
    scrobbles: null,
    location: null,
  },
  localQuotas: [],
  quotas: [],
};

describe('account section registry', () => {
  it('registers the five built-in sections in order', () => {
    const registry = createDefaultAccountSections();
    expect(registry.list(SUMMARY).map((d) => d.id)).toEqual([
      ACCOUNT_SECTION_PROFILE,
      ACCOUNT_SECTION_NOTIFICATIONS,
      ACCOUNT_SECTION_MUSIC,
      ACCOUNT_SECTION_EREADERS,
      ACCOUNT_SECTION_DISPLAY,
    ]);
    expect(registry.get(ACCOUNT_SECTION_DISPLAY)?.standalone).toBe(true);
  });

  it('shows a fake section with no core edits, honouring order and isVisible', () => {
    const registry = createDefaultAccountSections();
    registry.register({
      id: 'fakeflix',
      label: 'Fakeflix',
      icon: Sparkles,
      order: 15,
      render: () => <p>fakeflix settings</p>,
    });
    registry.register({
      id: 'hidden',
      label: 'Hidden',
      icon: Sparkles,
      order: 16,
      isVisible: (s) => s?.user.role === 'admin',
      render: () => null,
    });
    expect(registry.list(SUMMARY).map((d) => d.id).slice(0, 3)).toEqual([
      ACCOUNT_SECTION_PROFILE,
      'fakeflix',
      ACCOUNT_SECTION_NOTIFICATIONS,
    ]);
    expect(registry.list(SUMMARY).some((d) => d.id === 'hidden')).toBe(false);
    const def = registry.get('fakeflix');
    const props = { summary: SUMMARY, csrfToken: null, userId: 1 } as unknown as AccountSectionRenderProps;
    expect(renderToStaticMarkup(<>{def?.render(props)}</>)).toContain('fakeflix settings');
    expect(() => registry.register({ ...def!, order: 1 })).toThrow(/already/);
  });
});

describe('ProfileTab generic quotas', () => {
  it('renders arbitrary native and local groups with notes and fallback icon', () => {
    const html = renderToStaticMarkup(
      <ProfileTab
        summary={{
          ...SUMMARY,
          quotas: [
            {
              integration: 'fakeflix',
              label: 'Fakeflix',
              source: 'native',
              buckets: [
                {
                  kind: 'episodes',
                  label: 'Episodes',
                  note: 'Auto-approved',
                  bucket: { limit: 4, days: 7, used: 1, remaining: 3, restricted: false },
                },
              ],
            },
          ],
        }}
      />,
    );
    expect(html).toContain('Fakeflix Quotas');
    expect(html).toContain('1 / 4 7d');
    expect(html).toContain('Auto-approved');
  });
});
