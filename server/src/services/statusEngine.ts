import type Database from 'better-sqlite3';
import {
  StatusOverviewResponseSchema,
  type AdminServiceItem,
  type AuthUser,
  type ServiceHealthState,
  type ServiceStatusEntry,
  type StatusOverviewResponse,
} from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import { listAllAdminServices, listVisibleServicesForUser } from '../db/services.js';
import { probeUrl } from './probe.js';
import type { UptimeSnapshot, UptimeSource } from './status/types.js';

export interface StatusEngine {
  runOnce(): Promise<void>;
  start(): void;
  stop(): Promise<void>;
  getStatusForUser(user: AuthUser): StatusOverviewResponse;
}

export interface CreateStatusEngineOptions {
  readonly db: Database.Database;
  readonly config: AppConfig;
  readonly fetchImpl?: typeof fetch;
  /** Registered uptime sources, read each run; omit for probes only. */
  readonly uptimeSources?: () => readonly UptimeSource[];
  readonly logger?: {
    warn: (obj: Record<string, unknown>, msg: string) => void;
    info?: (obj: Record<string, unknown>, msg: string) => void;
    debug?: (obj: Record<string, unknown>, msg: string) => void;
  };
}

interface ActiveUptime {
  readonly source: UptimeSource;
  readonly snapshot: UptimeSnapshot;
}

interface ProbeSnapshot {
  readonly state: ServiceHealthState;
  readonly latencyMs: number | null;
  readonly statusCode: number | null;
  readonly checkedAt: string | null;
}

export function createStatusEngine(options: CreateStatusEngineOptions): StatusEngine {
  const { db, config, logger } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const uptimeSources = options.uptimeSources ?? ((): readonly UptimeSource[] => []);

  const snapshots = new Map<number, ProbeSnapshot>();
  let activeUptime: readonly ActiveUptime[] = [];
  let lastRunAt = new Date().toISOString();
  let running: Promise<void> | null = null;
  let timer: NodeJS.Timeout | null = null;

  async function probeService(service: AdminServiceItem): Promise<ProbeSnapshot> {
    if (!service.healthProbeUrl) {
      return {
        state: 'unknown',
        latencyMs: null,
        statusCode: null,
        checkedAt: null,
      };
    }

    const result = await probeUrl({
      url: service.healthProbeUrl,
      timeoutMs: config.statusProbeTimeoutMs,
      fetchImpl,
    });
    if (result.blockedReason !== undefined) {
      logger?.warn(
        { serviceId: service.id, slug: service.slug, reason: result.blockedReason },
        'Blocked SSRF-unsafe health probe URL',
      );
    } else if (result.errorName !== undefined) {
      logger?.debug?.(
        {
          serviceId: service.id,
          slug: service.slug,
          errorName: result.errorName,
          errorCode: result.errorCode,
        },
        'Health probe failed; marking offline',
      );
    }
    return {
      state: result.state,
      latencyMs: result.latencyMs,
      statusCode: result.statusCode,
      checkedAt: new Date().toISOString(),
    };
  }

  async function refreshUptimeSources(): Promise<void> {
    const configured = uptimeSources().filter((source) => source.isConfigured());
    const settled = await Promise.allSettled(configured.map((source) => source.fetch()));
    const nextSnapshots: ActiveUptime[] = [];
    settled.forEach((result, index) => {
      const source = configured[index];
      if (!source) return;
      if (result.status === 'fulfilled') {
        nextSnapshots.push({ source, snapshot: result.value });
      } else {
        const reason: unknown = result.reason;
        logger?.warn(
          {
            sourceId: source.id,
            err: reason instanceof Error ? reason.message : String(reason),
          },
          'Uptime source fetch failed',
        );
      }
    });
    activeUptime = nextSnapshots;
  }

  async function executeRun(): Promise<void> {
    const enabledServices = listAllAdminServices(db).filter((service) => service.enabled);

    const probeResults = await Promise.all(
      enabledServices.map(async (service) => ({
        serviceId: service.id,
        snapshot: await probeService(service),
      })),
    );

    const previousSnapshots = new Map(snapshots);
    snapshots.clear();
    for (const { serviceId, snapshot } of probeResults) {
      const before = previousSnapshots.get(serviceId);
      if (before && before.state !== snapshot.state) {
        logger?.info?.(
          { serviceId, from: before.state, to: snapshot.state },
          'Service status changed',
        );
      }
      snapshots.set(serviceId, snapshot);
    }

    await refreshUptimeSources();
    lastRunAt = new Date().toISOString();
  }

  function runOnce(): Promise<void> {
    if (running) {
      return running;
    }
    running = executeRun().finally(() => {
      running = null;
    });
    return running;
  }

  function start(): void {
    if (timer) {
      return;
    }
    const triggerRun = (): void => {
      void runOnce().catch((err: unknown) => {
        logger?.warn(
          { err: err instanceof Error ? err.message : 'Unknown error' },
          'Status probe run failed',
        );
      });
    };
    triggerRun();
    timer = setInterval(triggerRun, config.statusProbeIntervalMs);
    timer.unref();
  }

  async function stop(): Promise<void> {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (running) {
      await running.catch(() => {});
    }
  }

  function getStatusForUser(user: AuthUser): StatusOverviewResponse {
    const visibleServices = listVisibleServicesForUser(db, user);

    let onlineCount = 0;
    let degradedCount = 0;
    let offlineCount = 0;
    let unknownCount = 0;

    const entries: ServiceStatusEntry[] = visibleServices.map((service) => {
      const snapshot = snapshots.get(service.id) ?? {
        state: 'unknown' as const,
        latencyMs: null,
        statusCode: null,
        checkedAt: null,
      };

      switch (snapshot.state) {
        case 'online':
          onlineCount += 1;
          break;
        case 'degraded':
          degradedCount += 1;
          break;
        case 'offline':
          offlineCount += 1;
          break;
        case 'unknown':
          unknownCount += 1;
          break;
      }

      let uptime24h: number | null = null;
      for (const { snapshot: uptime } of activeUptime) {
        const value =
          uptime.uptimeByKey.get(service.name.toLowerCase()) ??
          uptime.uptimeByKey.get(service.slug.toLowerCase());
        if (value !== undefined) {
          uptime24h = value;
          break;
        }
      }

      return {
        serviceId: service.id,
        slug: service.slug,
        name: service.name,
        category: service.category,
        state: snapshot.state,
        latencyMs: snapshot.latencyMs,
        statusCode: snapshot.statusCode,
        checkedAt: snapshot.checkedAt,
        uptime24h,
      };
    });

    let overall: ServiceHealthState = 'unknown';
    if (offlineCount > 0) {
      overall = 'offline';
    } else if (degradedCount > 0) {
      overall = 'degraded';
    } else if (onlineCount > 0) {
      overall = 'online';
    }

    return StatusOverviewResponseSchema.parse({
      summary: {
        overall,
        onlineCount,
        degradedCount,
        offlineCount,
        unknownCount,
        totalCount: entries.length,
      },
      services: entries,
      incident: activeUptime.find(({ snapshot }) => snapshot.incident !== null)?.snapshot.incident ?? null,
      uptimeProviders: activeUptime.map(({ source }) => ({ id: source.id, name: source.name })),
      updatedAt: lastRunAt,
    });
  }

  return {
    runOnce,
    start,
    stop,
    getStatusForUser,
  };
}
