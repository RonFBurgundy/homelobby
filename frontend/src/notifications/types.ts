import type { FeatureRequirement } from '../features/availability';

export interface UnifiedInboxItem {
  /** `${adapterId}:${itemId}` */
  readonly key: string;
  readonly adapterId: string;
  readonly itemId: string;
  readonly sourceLabel: string;
  readonly title: string;
  readonly body: string;
  readonly link: string | null;
  readonly createdAt: string;
  readonly read: boolean;
}

/** `requiresAnyFeature` keeps the source out of every fetch and poll until one listed feature is available. */
export interface InboxAdapter extends FeatureRequirement {
  readonly id: string;
  readonly label: string;
  fetchItems(): Promise<UnifiedInboxItem[]>;
  fetchUnread(): Promise<number>;
  markRead(itemId: string): Promise<void>;
  markAllRead(): Promise<void>;
  remove?(itemId: string): Promise<void>;
}

export interface InboxRegistry {
  /** Throws on a bad or duplicate id. Returns an unregister function. */
  register(adapter: InboxAdapter): () => void;
  /** Adapters whose feature requirement is met; every adapter when `available` is omitted. */
  list(available?: ReadonlySet<string>): readonly InboxAdapter[];
  get(id: string): InboxAdapter | undefined;
}
