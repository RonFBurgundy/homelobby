import { Sparkles } from 'lucide-react';
import { DiscoverView } from '../../components/views';
import { navigate } from '../../navigation';
import type { PageContext, PageDef } from '../types';

function DiscoverPage({ ctx }: { readonly ctx: PageContext }): JSX.Element {
  return (
    <DiscoverView
      key={ctx.featureKey}
      availableFeatures={ctx.availableFeatures}
      active
      isAdmin={ctx.isAdmin}
      csrfToken={ctx.csrfToken}
      userId={ctx.user.id}
      initialFilter={ctx.filter}
      browse={ctx.browse}
      onFilterChange={(filter) => navigate({ tab: 'discover', filter })}
      onNavigate={ctx.navigate}
    />
  );
}

export const discoverPage: PageDef = {
  id: 'discover',
  label: 'Discover',
  description: 'Trending movies, TV, music & books',
  group: 'media',
  icon: Sparkles,
  order: 10,
  mobile: true,
  usesDiscoverFeatures: true,
  render: (ctx) => <DiscoverPage ctx={ctx} />,
};
