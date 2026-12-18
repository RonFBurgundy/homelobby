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

export interface InboxAdapter {
  readonly id: string;
  readonly label: string;
  fetchItems(): Promise<UnifiedInboxItem[]>;
  fetchUnread(): Promise<number>;
  markRead(itemId: string): Promise<void>;
  markAllRead(): Promise<void>;
  remove?(itemId: string): Promise<void>;
}

export interface InboxRegistry {
  register(adapter: InboxAdapter): void;
  list(): readonly InboxAdapter[];
  get(id: string): InboxAdapter | undefined;
}
