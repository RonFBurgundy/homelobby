import type { ConnectionDetail } from '@homelobby/shared';
import { z } from 'zod';

/** Shelfmark 1.9 adds this object to `GET /api/health`; older versions omit it. */
const SchedulerSchema = z.object({
  enabled: z.boolean(),
  healthy: z.boolean(),
  seconds_since_last_cycle: z.number().finite().min(0).nullable().optional(),
});

const HealthSchema = z.object({ scheduler: SchedulerSchema });

function ago(seconds: number): string {
  if (seconds < 90) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes}m ago`;
  const hours = Math.round(seconds / 3600);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(seconds / 86_400)}d ago`;
}

/**
 * The Hardcover sync scheduler's health, from Shelfmark's own verdict. Shelfmark already weighs
 * the last cycle against its configured interval (which can be hours), so a fixed "stale after
 * N minutes" rule here would raise false alarms; `healthy` is trusted and the age is shown.
 * Returns nothing for a body without the field, so older Shelfmark versions show no line.
 */
export function describeShelfmarkHealth(body: unknown): readonly ConnectionDetail[] {
  const parsed = HealthSchema.safeParse(body);
  if (!parsed.success) return [];
  const { enabled, healthy, seconds_since_last_cycle: seconds } = parsed.data.scheduler;
  const label = 'Hardcover sync scheduler';
  const last =
    typeof seconds === 'number' ? `last cycle ${ago(seconds)}` : 'no cycle has finished yet';
  if (!enabled) return [{ label, value: 'Off', tone: 'neutral' }];
  if (!healthy) return [{ label, value: `Stale or failing (${last})`, tone: 'warn' }];
  return [{ label, value: `Running (${last})`, tone: 'good' }];
}
