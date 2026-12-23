import type { AuthUser, Banner } from '@homelobby/shared';

/** A producer of banners. Register one per origin (admin announcements, Uptime Kuma, ...). */
export interface BannerSource {
  readonly id: string;
  isConfigured(): boolean;
  /** Banners that exist now for this viewer; the registry applies the time window and ordering. */
  list(user: AuthUser): Promise<readonly Banner[]>;
}

export interface BannerRegistry {
  /** Throws on a duplicate id. */
  register(source: BannerSource): void;
  sources(): readonly BannerSource[];
  /** Active banners for the viewer, most severe first. A failing source is logged and skipped. */
  listActive(user: AuthUser, now?: Date): Promise<Banner[]>;
}
