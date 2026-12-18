import { Inbox } from 'lucide-react';
import { MyRequestsView } from '../../components/views';
import type { PageDef } from '../types';

export const requestsPage: PageDef = {
  id: 'requests',
  label: 'My Requests',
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
      onNavigate={ctx.navigate}
    />
  ),
};
