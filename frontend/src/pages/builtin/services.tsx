import { Compass } from 'lucide-react';
import { lazyPageView } from '../lazy';
import type { PageDef } from '../types';

const ServicesView = lazyPageView('services', () =>
  import('../../components/views/ServicesView').then((m) => ({ default: m.ServicesView })),
);

export const servicesPage: PageDef = {
  id: 'services',
  label: 'Services',
  description: 'Service directory & launchpad',
  group: 'homelab',
  icon: Compass,
  order: 60,
  render: (ctx) => (
    <ServicesView
      isAdmin={ctx.isAdmin}
      csrfToken={ctx.csrfToken}
      userId={ctx.user.id}
      statusByServiceId={ctx.status.available ? ctx.status.state.statusByServiceId : undefined}
      onOpenSettings={() => ctx.navigate('settings:general')}
    />
  ),
};
