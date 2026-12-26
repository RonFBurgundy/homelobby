import type { ReactElement } from 'react';

/** Clicks the open handler on the `ArtCard` returned by `RecentRequestCard`. */
export function clickRecentRequestCard(element: unknown): void {
  const card = element as ReactElement<{ readonly onOpen: () => void }>;
  card.props.onOpen();
}
