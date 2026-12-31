import { Sparkles } from 'lucide-react';
import { navigate } from '../../navigation';
import { lazyPageView } from '../lazy';
import type { PageContext, PageDef } from '../types';

const DiscoverView = lazyPageView('discover', () =>
  import('../../components/views/DiscoverView').then((m) => ({ default: m.DiscoverView })),
);

function DiscoverPage({ ctx }: { readonly ctx: PageContext }): JSX.Element {
  return (
    <DiscoverView
      key={ctx.featureKey}
      availableFeatures={ctx.availableFeatures}
      active
      isAdmin={ctx.isAdmin}
      csrfToken={ctx.csrfToken}
      userId={ctx.user.id}
      username={ctx.user.username}
      initialFilter={ctx.filter}
      browse={ctx.browse}
      pageContext={ctx}
      initialSection={ctx.section}
      onSectionChange={(filter, section) =>
        navigate({ tab: 'discover', filter, ...(section ? { section } : {}) })
      }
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
