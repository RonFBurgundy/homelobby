import type { DiscoverFilterDescriptor } from './registryTypes';

/** "a", "a & b", "a, b & c". */
function joinTopics(topics: readonly string[]): string {
  if (topics.length <= 1) {
    return topics[0] ?? '';
  }
  return `${topics.slice(0, -1).join(', ')} & ${topics[topics.length - 1] ?? ''}`;
}

/** Keeps acronyms ("TV") and lowercases the rest, so a label reads inside a sentence. */
function labelAsTopic(label: string): string {
  return label === label.toUpperCase() ? label : label.toLowerCase();
}

/**
 * What the visible filters cover, for copy such as the search placeholder. Uses each filter's
 * `searchTopic`; when none declares one, falls back to the filter labels.
 */
export function describeDiscoverTopics(filters: ReadonlyArray<DiscoverFilterDescriptor>): string[] {
  const declared = filters.flatMap((filter) => (filter.searchTopic ? [filter.searchTopic] : []));
  return declared.length > 0 ? declared : filters.map((filter) => labelAsTopic(filter.label));
}

export function searchPlaceholderFor(
  active: DiscoverFilterDescriptor | undefined,
  topics: readonly string[],
): string {
  return active?.searchPlaceholder ?? (topics.length > 0 ? `Search ${joinTopics(topics)}...` : 'Search...');
}

export function searchLabelFor(topics: readonly string[]): string {
  return topics.length > 0 ? `Search ${joinTopics(topics)}` : 'Search';
}

export function discoverEmptyStateText(topics: readonly string[]): string {
  return topics.length > 0
    ? `Connect a service for ${joinTopics(topics)} to populate your unified Discover home screen.`
    : 'No media services are set up on this server.';
}
