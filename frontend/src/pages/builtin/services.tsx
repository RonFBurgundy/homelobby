import { Compass } from 'lucide-react';
import { ServicesView } from '../../components/views';
import type { PageDef } from '../types';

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
      onOpenSettings={() => ctx.navigate('settings:launchpad')}
    />
  ),
};
