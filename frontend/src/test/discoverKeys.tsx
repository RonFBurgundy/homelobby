import { screen, within } from '@testing-library/react';
import { useState } from 'react';
import { DiscoverTypeKeys } from '../components/layout/DiscoverTypeKeys';
import { DiscoverView, type DiscoverViewProps } from '../components/views/DiscoverView';
import { DISCOVER_ALL_ICON, filterDiscoverRegistry, getDefaultDiscoverRegistry } from '../discover';

const NAV_NAME = 'Discover types';

/** DiscoverView driven by the header's type keys, with the filter held the way the route holds it. */
export function DiscoverWithTypeKeys(props: DiscoverViewProps): JSX.Element {
  const [filter, setFilter] = useState<string>(props.initialFilter ?? 'all');
  const registry = filterDiscoverRegistry(
    props.registry ?? getDefaultDiscoverRegistry(),
    props.availableFeatures,
  );
  const change = (next: string): void => {
    setFilter(next);
    props.onFilterChange?.(next);
  };
  return (
    <>
      <nav aria-label={NAV_NAME}>
        <DiscoverTypeKeys
          filters={[{ id: 'all', label: 'All', icon: DISCOVER_ALL_ICON }, ...registry.filters()]}
          active={filter}
          onChange={change}
          sizeClass="w-9"
        />
      </nav>
      <DiscoverView {...props} initialFilter={filter} onFilterChange={change} />
    </>
  );
}

export function typeKey(name: string): HTMLElement {
  return within(screen.getByRole('navigation', { name: NAV_NAME })).getByRole('button', { name });
}

export function queryTypeKey(name: string): HTMLElement | null {
  return within(screen.getByRole('navigation', { name: NAV_NAME })).queryByRole('button', { name });
}
