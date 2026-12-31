import type { DetailRef } from '../../../detail';
import { isFeatureMet } from '../../../features/availability';
import type { NavRoute } from '../../../navigation';
import type { FeedRowDensity } from '../../ui';

/** One row of the All saved page. */
export interface SavedRowInput {
  readonly id: string;
  readonly label: string;
  readonly title: string;
  readonly density: FeedRowDensity;
  readonly cards: readonly JSX.Element[];
  readonly seeAll?: { readonly filterId: string; readonly sectionId: string };
}

export interface SavedRowSourceArgs {
  readonly userId: number | null;
  readonly csrfToken: string | null;
  /** Grows each time the page's Refresh is pressed. */
  readonly refreshKey: number;
  openDetail(ref: DetailRef): void;
  navigate(route: NavRoute): void;
}

export interface SavedRowSourceResult {
  readonly rows: readonly SavedRowInput[];
  readonly loading: boolean;
  readonly error: string | null;
}

/** Adds rows of its own after the saved kinds. */
export interface SavedRowSource {
  readonly id: string;
  readonly order: number;
  readonly requiresAnyFeature?: readonly string[];
  /** A React hook: it runs in a component of its own, one per source. */
  useRows(args: SavedRowSourceArgs): SavedRowSourceResult;
}

const sources: SavedRowSource[] = [];

/** Throws on a duplicate id. Returns an unregister function. */
export function registerSavedRowSource(source: SavedRowSource): () => void {
  if (sources.some((entry) => entry.id === source.id)) {
    throw new Error(`Duplicate saved row source: ${source.id}`);
  }
  sources.push(source);
  return () => {
    const index = sources.indexOf(source);
    if (index >= 0) sources.splice(index, 1);
  };
}

/** The sources the available features allow, by ascending `order`. */
export function listSavedRowSources(
  available: ReadonlySet<string>,
): ReadonlyArray<SavedRowSource> {
  return sources
    .filter((source) => isFeatureMet(source, available))
    .sort((a, b) => a.order - b.order);
}
