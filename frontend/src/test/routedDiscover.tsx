import { useEffect, useState } from 'react';
import { DiscoverView, type DiscoverViewProps } from '../components/views/DiscoverView';
import { DiscoverTypeKeys } from '../components/layout/DiscoverTypeKeys';
import { DISCOVER_ALL_ICON, filterDiscoverRegistry, getDefaultDiscoverRegistry } from '../discover';
import { initHistory, navigate, parseRoute, subscribe, type NavRoute } from '../navigation';

/** The route read from the address bar, the way the app follows it (our changes and Back). */
function useRoute(): NavRoute {
  const [route, setRoute] = useState<NavRoute>(() => parseRoute(window.location.hash));
  useEffect(() => {
    const sync = (): void => setRoute(parseRoute(window.location.hash));
    initHistory(window.location.hash);
    const unsubscribe = subscribe(sync);
    window.addEventListener('popstate', sync);
    sync();
    return () => {
      unsubscribe();
      window.removeEventListener('popstate', sync);
    };
  }, []);
  return route;
}

/** DiscoverView and the header's type keys wired to real history, as `pages/builtin/discover` does. */
export function RoutedDiscover(
  props: Omit<
    DiscoverViewProps,
    'initialFilter' | 'initialSection' | 'onFilterChange' | 'onSectionChange'
  >,
): JSX.Element {
  const route = useRoute();
  const registry = filterDiscoverRegistry(
    props.registry ?? getDefaultDiscoverRegistry(),
    props.availableFeatures,
  );
  const change = (filter: string): void => navigate({ tab: 'discover', filter });
  return (
    <>
      <nav aria-label="Discover types">
        <DiscoverTypeKeys
          filters={[{ id: 'all', label: 'All', icon: DISCOVER_ALL_ICON }, ...registry.filters()]}
          active={route.filter}
          onChange={change}
          sizeClass="w-9"
        />
      </nav>
      <DiscoverView
        {...props}
        initialFilter={route.filter}
        initialSection={route.section}
        onFilterChange={change}
        onSectionChange={(filter, section) =>
          navigate({ tab: 'discover', filter, ...(section ? { section } : {}) })
        }
      />
    </>
  );
}
