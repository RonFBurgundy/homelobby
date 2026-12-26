import { Inbox } from 'lucide-react';
import { lazyPageView } from '../lazy';
import type { PageDef } from '../types';

const MyRequestsView = lazyPageView('requests', () =>
  import('../../components/views/MyRequestsView').then((m) => ({ default: m.MyRequestsView })),
);

export const requestsPage: PageDef = {
  id: 'requests',
  label: 'My requests',
  description: 'All your requests across every service',
  group: 'media',
  icon: Inbox,
  order: 40,
  mobile: true,
  usesDiscoverFeatures: true,
  render: (ctx) => (
    <MyRequestsView
      key={ctx.featureKey}
      availableFeatures={ctx.availableFeatures}
      active
      csrfToken={ctx.csrfToken}
      userId={ctx.user.id}
      isAdmin={ctx.isAdmin}
      onNavigate={ctx.navigate}
    />
  ),
};
