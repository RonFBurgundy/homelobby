import type Database from 'better-sqlite3';
import { z } from 'zod';
import {
  StatusOverviewResponseSchema,
  type AdminServiceItem,
  type AuthUser,
  type ServiceHealthState,
  type ServiceStatusEntry,
  type StatusOverviewResponse,
  type UptimeKumaIncident,
} from '@homelobby/shared';
import type { AppConfig } from '../config.js';
import { listAllAdminServices, listVisibleServicesForUser } from '../db/services.js';
import { validateServiceUrl } from '../security/ssrf.js';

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
  readonly logger?: {
    warn: (obj: Record<string, unknown>, msg: string) => void;
    info?: (obj: Record<string, unknown>, msg: string) => void;
    debug?: (obj: Record<string, unknown>, msg: string) => void;
  };
}

interface ProbeSnapshot {
  readonly state: ServiceHealthState;
  readonly latencyMs: number | null;
  readonly statusCode: number | null;
  readonly checkedAt: string | null;
}

const UptimeKumaRawIncidentSchema = z.object({
  title: z.string(),
  content: z.string(),
  style: z.string().optional().default('info'),
  createdDate: z.string().nullable().optional().default(null),
});

const UptimeKumaMonitorSchema = z.object({
  id: z.union([z.number().int(), z.string().min(1)]).transform((v) => String(v)),
  name: z.string().min(1),
});

const UptimeKumaStatusPageSchema = z.object({
  incident: z.unknown().nullable().optional().default(null),
  publicGroupList: z
    .array(
      z.object({
        monitorList: z.array(UptimeKumaMonitorSchema).optional().default([]),
      }),
    )
    .optional()
    .default([]),
});

const UptimeKumaHeartbeatSchema = z.object({
  uptimeList: z.record(z.string(), z.number()).optional().default({}),
});

function classifyStatusCode(statusCode: number): ServiceHealthState {
  if ((statusCode >= 200 && statusCode <= 399) || statusCode === 401 || statusCode === 403) {
    return 'online';
  }
  return 'degraded';
}

function normalizeUptimePercentage(raw: number): number {
  const scaled = raw <= 1 ? raw * 100 : raw;
  const rounded = Math.round(scaled * 100) / 100;
  return Math.min(100, Math.max(0, rounded));
}

/** Network error code (ECONNREFUSED, ENOTFOUND, ...) from a fetch failure or its cause, if any. */
function probeErrorCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const direct = 'code' in err ? err.code : undefined;
  if (typeof direct === 'string') return direct;
  const cause = 'cause' in err ? err.cause : undefined;
  if (typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string') {
    return cause.code;
  }
  return undefined;
}

export function createStatusEngine(options: CreateStatusEngineOptions): StatusEngine {
  const { db, config, logger } = options;
  const fetchImpl = options.fetchImpl ?? fetch;

  const snapshots = new Map<number, ProbeSnapshot>();
  let uptimeByKey = new Map<string, number>();
  let incident: UptimeKumaIncident | null = null;
  let kumaActive = false;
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

    const nowIso = new Date().toISOString();
    const validation = validateServiceUrl(service.healthProbeUrl);
    if (!validation.ok || !validation.url) {
      logger?.warn(
        { serviceId: service.id, slug: service.slug, reason: validation.reason },
        'Blocked SSRF-unsafe health probe URL',
      );
      return {
        state: 'offline',
        latencyMs: null,
        statusCode: null,
        checkedAt: nowIso,
      };
    }

    const startedAt = performance.now();
    try {
      const response = await fetchImpl(validation.url.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(config.statusProbeTimeoutMs),
      });
      const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
      await response.body?.cancel().catch(() => {});

      return {
        state: classifyStatusCode(response.status),
        latencyMs,
        statusCode: response.status,
        checkedAt: new Date().toISOString(),
      };
    } catch (err) {
      const errorCode = probeErrorCode(err);
      logger?.debug?.(
        {
          serviceId: service.id,
          slug: service.slug,
          errorName: err instanceof Error ? err.name : typeof err,
          errorCode,
        },
        'Health probe failed; marking offline',
      );
      return {
        state: 'offline',
        latencyMs: null,
        statusCode: null,
        checkedAt: new Date().toISOString(),
      };
    }
  }

  async function refreshUptimeKuma(): Promise<void> {
    const rawUrl = config.uptimeKumaUrl.trim();
    const slug = config.uptimeKumaSlug.trim();

    if (!rawUrl || !slug) {
      kumaActive = false;
      uptimeByKey = new Map();
      incident = null;
      return;
    }

    const validation = validateServiceUrl(rawUrl);
    if (!validation.ok || !validation.url) {
      logger?.warn({ reason: validation.reason }, 'Skipping Uptime Kuma fetch: invalid URL');
      kumaActive = false;
      uptimeByKey = new Map();
      incident = null;
      return;
    }

    const baseUrl = validation.url.toString().replace(/\/+$/, '');
    const encodedSlug = encodeURIComponent(slug);

    try {
      const [statusRes, heartbeatRes] = await Promise.all([
        fetchImpl(`${baseUrl}/api/status-page/${encodedSlug}`, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(config.statusProbeTimeoutMs),
        }),
        fetchImpl(`${baseUrl}/api/status-page/heartbeat/${encodedSlug}`, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(config.statusProbeTimeoutMs),
        }),
      ]);

      if (!statusRes.ok || !heartbeatRes.ok) {
        await Promise.all([
          statusRes.body?.cancel().catch(() => {}),
          heartbeatRes.body?.cancel().catch(() => {}),
        ]);
        throw new Error(
          `Uptime Kuma returned HTTP ${statusRes.status}/${heartbeatRes.status}`,
        );
      }

      const [statusJson, heartbeatJson]: [unknown, unknown] = await Promise.all([
        statusRes.json(),
        heartbeatRes.json(),
      ]);

      const parsedStatus = UptimeKumaStatusPageSchema.parse(statusJson);
      const parsedHeartbeat = UptimeKumaHeartbeatSchema.parse(heartbeatJson);

      const parsedIncident =
        parsedStatus.incident !== null
          ? UptimeKumaRawIncidentSchema.safeParse(parsedStatus.incident)
          : null;

      const nextUptimeByKey = new Map<string, number>();
      for (const group of parsedStatus.publicGroupList) {
        for (const monitor of group.monitorList) {
          const rawUptime = parsedHeartbeat.uptimeList[`${monitor.id}_24`];
          if (typeof rawUptime === 'number' && Number.isFinite(rawUptime)) {
            nextUptimeByKey.set(
              monitor.name.trim().toLowerCase(),
              normalizeUptimePercentage(rawUptime),
            );
          }
        }
      }

      uptimeByKey = nextUptimeByKey;
      incident = parsedIncident?.success ? parsedIncident.data : null;
      kumaActive = true;
    } catch (err) {
      logger?.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'Uptime Kuma status fetch failed',
      );
      kumaActive = false;
      uptimeByKey = new Map();
      incident = null;
    }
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

    await refreshUptimeKuma();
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

      const uptime24h = kumaActive
        ? (uptimeByKey.get(service.name.toLowerCase()) ??
          uptimeByKey.get(service.slug.toLowerCase()) ??
          null)
        : null;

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
      incident: kumaActive ? incident : null,
      source: kumaActive ? 'probes+uptime_kuma' : 'probes',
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
