import { createContext } from 'react';

/** The Refresh of the page shown under a host's tool row. */
export interface ToolRowRefresh {
  readonly onRefresh: () => void;
  readonly refreshing: boolean;
  readonly label: string;
}

/** A host's tool row that a page's `ViewToolbar` moves its tools into. */
export interface ToolRow {
  /** Where the tools are drawn; null until the host has mounted it. */
  readonly target: HTMLElement | null;
  readonly setRefresh: (handler: ToolRowRefresh | null) => void;
}

/** Null on standalone pages, where a `ViewToolbar` draws its own row. */
export const ToolRowContext = createContext<ToolRow | null>(null);
