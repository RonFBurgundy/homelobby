import type { DiscoverFilterDescriptor } from '../../discover/registryTypes';
import { prefetchPage } from '../../pages/lazy';

/** A Discover type key: whatever the registry offers this viewer, "All" first. */
export type DiscoverFilterKey = Pick<DiscoverFilterDescriptor, 'id' | 'label' | 'icon'>;

export interface DiscoverTypeKeysProps {
  filters: ReadonlyArray<DiscoverFilterKey>;
  /** The lit key, or null away from Discover. */
  active: string | null;
  onChange: (filter: string) => void;
  /** Width and padding for the bay the keys sit in. */
  sizeClass: string;
}

/** Icon-only Discover type keys for the header transport bay; the label is the accessible name. */
export function DiscoverTypeKeys({
  filters,
  active,
  onChange,
  sizeClass,
}: DiscoverTypeKeysProps): JSX.Element {
  const prefetch = (): void => {
    void prefetchPage('discover');
  };
  return (
    <>
      {filters.map((filter) => {
        const engaged = active === filter.id;
        return (
          <button
            key={filter.id}
            type="button"
            aria-label={filter.label}
            aria-current={engaged ? 'page' : undefined}
            data-active={engaged}
            onClick={() => onChange(filter.id)}
            onPointerEnter={prefetch}
            onFocus={prefetch}
            title={filter.label}
            className={`tape-deck-btn h-9 shrink-0 ${sizeClass}`}
          >
            {engaged && <span className="tape-deck-indicator" aria-hidden="true" />}
            <filter.icon className="h-4 w-4" aria-hidden="true" />
          </button>
        );
      })}
    </>
  );
}
