import { User } from 'lucide-react';
import { ACCOUNT_SECTION_PROFILE, hasAccountSectionId } from '../../account/sectionIds';
import { lazyPageView } from '../lazy';
import type { PageDef } from '../types';

const AccountView = lazyPageView('account', () =>
  import('../../components/views/AccountView').then((m) => ({ default: m.AccountView })),
);

const DEFAULT_SECTION = ACCOUNT_SECTION_PROFILE;

export const accountPage: PageDef = {
  id: 'account',
  label: 'Account',
  description: 'Profile, notifications & display',
  group: 'homelab',
  icon: User,
  order: 120,
  hiddenFromMenu: true,
  defaultSection: DEFAULT_SECTION,
  resolveSection: (raw) => (hasAccountSectionId(raw) ? raw : DEFAULT_SECTION),
  render: (ctx) => (
    <AccountView
      availableFeatures={ctx.availableFeatures}
      active
      csrfToken={ctx.csrfToken}
      userId={ctx.user.id}
      initialSection={ctx.section ?? DEFAULT_SECTION}
      onOpenGuides={() => ctx.navigate('guides')}
      {...(ctx.onSignOut !== undefined ? { onSignOut: ctx.onSignOut } : {})}
    />
  ),
};
