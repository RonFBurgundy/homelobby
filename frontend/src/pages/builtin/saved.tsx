import { Bookmark } from 'lucide-react';
import { getDefaultDiscoverSections } from '../../discover/sections';
import { lazyPageView } from '../lazy';

const SavedView = lazyPageView('saved', () =>
  import('../../components/views/SavedView').then((m) => ({ default: m.SavedView })),
);

// A section only, no page of its own. No feature gate: any integration may save items.
const releaseSection = getDefaultDiscoverSections().register({
  filterId: 'all',
  id: 'saved',
  hasFilters: true,
  label: 'Saved',
  icon: Bookmark,
  order: 10,
  render: (ctx) => (
    <SavedView
      userId={ctx.user.id}
      csrfToken={ctx.csrfToken}
      availableFeatures={ctx.availableFeatures}
    />
  ),
});
// Hot reload re-runs this module: drop the old entry so registering again does not throw.
import.meta.hot?.dispose(releaseSection);
