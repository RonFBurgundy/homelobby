import { HttpUrlSchema, type MusicItemType } from '@homelobby/shared';
import { isSafeUpstreamPath } from '../../../security/upstreamPath.js';

export function isAllowedCoverPath(raw: string): boolean {
  return isSafeUpstreamPath(raw, ['/api/library/', '/api/discovery/']);
}

export function normalizeTrackseerrCoverUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.startsWith('https://')) {
    return trimmed;
  }
  if (isAllowedCoverPath(trimmed)) {
    return `/api/requests/music/cover?path=${encodeURIComponent(trimmed)}`;
  }
  return null;
}

export function normalizeOptionalString(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizeItemType(raw: unknown): MusicItemType {
  if (raw === 'track') {
    return 'track';
  }
  if (raw === 'artist') {
    return 'artist';
  }
  return 'album';
}

export function optionalCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

export function asRec(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function nonNegInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

export function asStr(val: unknown): string | null {
  return typeof val === 'string' && val.length > 0 ? val : null;
}

export function asNum(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

export function asHttpUrl(value: unknown): string | null {
  const s = asStr(value);
  if (!s) return null;
  const parsed = HttpUrlSchema.safeParse(s);
  return parsed.success ? parsed.data : null;
}
