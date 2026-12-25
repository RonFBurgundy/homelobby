import type { StatusIncident } from '@homelobby/shared';

/** What one uptime source knows right now. */
export interface UptimeSnapshot {
  /** Lowercased service name or slug to 24h uptime percent (0-100). */
  readonly uptimeByKey: ReadonlyMap<string, number>;
  readonly incident: StatusIncident | null;
}

/** A producer of 24h uptime figures and an optional incident (Uptime Kuma, ...). */
export interface UptimeSource {
  readonly id: string;
  readonly name: string;
  isConfigured(): boolean;
  /** Throws on failure; the status engine logs it and treats the source as inactive for the run. */
  fetch(): Promise<UptimeSnapshot>;
}

export interface UptimeSourceRegistry {
  /** Throws on an invalid or duplicate id. */
  register(source: UptimeSource): void;
  /** Registration order; the first source with a value for a service wins. */
  sources(): readonly UptimeSource[];
}
