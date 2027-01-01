import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { isFeatureMet } from '../features/availability';
import type { PageContext } from '../pages/types';

/** One page of a media type, opened from an icon button at the end of the Discover search bar. */
export interface DiscoverSectionDef {
  /** The Discover filter the section belongs to. */
  readonly filterId: string;
  /** `[a-z0-9-]`, unique within its filter; doubles as the route segment. */
  readonly id: string;
  /** Accessible name and tooltip of the button. */
  readonly label: string;
  readonly icon: LucideIcon;
  /** Button position; lower first. */
  readonly order: number;
  readonly requiresAnyFeature?: readonly string[];
  /** While this section is open, typed search lists library results of its type first. */
  readonly prefersLibrary?: boolean;
  /** The section has an eye; a placeholder holds its place while the section's code loads. */
  readonly hasFilters?: boolean;
  render(ctx: PageContext): ReactNode;
}

export interface DiscoverSectionRegistry {
  /** Throws on a bad id or a duplicate filter + id. Returns an unregister function. */
  register(def: DiscoverSectionDef): () => void;
  /** The filter's sections the available features allow, by ascending `order`. */
  forFilter(filterId: string, available: ReadonlySet<string>): ReadonlyArray<DiscoverSectionDef>;
  get(filterId: string, id: string, available: ReadonlySet<string>): DiscoverSectionDef | undefined;
}

const SECTION_ID_PATTERN = /^[a-z0-9-]{1,40}$/;

export function createDiscoverSectionRegistry(): DiscoverSectionRegistry {
  const entries: DiscoverSectionDef[] = [];

  const forFilter: DiscoverSectionRegistry['forFilter'] = (filterId, available) =>
    entries
      .filter((def) => def.filterId === filterId && isFeatureMet(def, available))
      .sort((a, b) => a.order - b.order);

  return {
    register(def) {
      if (!SECTION_ID_PATTERN.test(def.id)) {
        throw new Error(`Invalid discover section id: ${def.id}`);
      }
      if (entries.some((entry) => entry.filterId === def.filterId && entry.id === def.id)) {
        throw new Error(`Duplicate discover section: ${def.filterId}/${def.id}`);
      }
      entries.push(def);
      return () => {
        const index = entries.indexOf(def);
        if (index >= 0) entries.splice(index, 1);
      };
    },
    forFilter,
    get: (filterId, id, available) => forFilter(filterId, available).find((def) => def.id === id),
  };
}

let defaultSections: DiscoverSectionRegistry | null = null;

/** The app-wide registry; page modules fill it when they are imported. */
export function getDefaultDiscoverSections(): DiscoverSectionRegistry {
  defaultSections ??= createDiscoverSectionRegistry();
  return defaultSections;
}
