import { User } from 'lucide-react';
import { getDefaultAccountSections } from '../../account';
import { AccountView } from '../../components/views';
import type { PageDef } from '../types';

const DEFAULT_SECTION = 'profile';

export const accountPage: PageDef = {
  id: 'account',
  label: 'Account',
  description: 'Profile, notifications & display',
  group: 'homelab',
  icon: User,
  order: 120,
  hiddenFromMenu: true,
  defaultSection: DEFAULT_SECTION,
  resolveSection: (raw) => getDefaultAccountSections().ids().find((id) => id === raw) ?? DEFAULT_SECTION,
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
