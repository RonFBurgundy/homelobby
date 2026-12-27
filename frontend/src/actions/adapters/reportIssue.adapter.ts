import { AlertTriangle } from 'lucide-react';
import type { RecentRequestItem, SeerrRequestRecord } from '@homelobby/shared';
import { getBookCoverUrl } from '../../services';
import {
  SEERR_ISSUE_UNAVAILABLE_REASON,
  buildBookReport,
  buildMediaReport,
  buildMusicDetailReport,
  buildRequestIssueReport,
  type RequestIssueTarget,
  type SeerrSeasonInput,
} from '../../components/views/issues/issuesRegistry';
import type {
  TitleActionAdapter,
  TitleActionContext,
  TitleActionItem,
  TitleActionSurface,
  TitleActionTarget,
} from '../types';

const REPORT_ISSUE_SURFACES: readonly TitleActionSurface[] = ['window', 'row-tools'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function isSeerrSeasonInput(value: unknown): value is SeerrSeasonInput {
  if (!isRecord(value)) return false;
  const hasSeasonNumber = typeof value.seasonNumber === 'number';
  const hasNumber = typeof value.number === 'number';
  if (!hasSeasonNumber && !hasNumber) return false;
  if (value.episodeCount !== undefined && typeof value.episodeCount !== 'number') return false;
  return true;
}

interface MediaDetailPayload {
  readonly id?: number;
  readonly mediaType: 'movie' | 'tv';
  readonly title: string;
  readonly mediaDbId?: number | null;
  readonly seasons?: readonly SeerrSeasonInput[];
}

function isMediaDetailPayload(value: unknown): value is MediaDetailPayload {
  if (!isRecord(value)) return false;
  if (value.mediaType !== 'movie' && value.mediaType !== 'tv') return false;
  if (typeof value.title !== 'string') return false;
  if (value.id !== undefined && typeof value.id !== 'number') return false;
  if (
    value.mediaDbId !== undefined &&
    value.mediaDbId !== null &&
    typeof value.mediaDbId !== 'number'
  ) {
    return false;
  }
  if (
    value.seasons !== undefined &&
    (!Array.isArray(value.seasons) || !value.seasons.every(isSeerrSeasonInput))
  ) {
    return false;
  }
  return true;
}

function unwrapMediaDetail(payload: unknown): MediaDetailPayload | null {
  if (isMediaDetailPayload(payload)) return payload;
  if (isRecord(payload) && isMediaDetailPayload(payload.detail)) return payload.detail;
  return null;
}

function isSeerrRequestRecord(value: unknown): value is SeerrRequestRecord {
  if (!isRecord(value)) return false;
  if (
    typeof value.id !== 'number' ||
    (value.mediaType !== 'movie' && value.mediaType !== 'tv') ||
    typeof value.mediaId !== 'number' ||
    typeof value.title !== 'string' ||
    typeof value.status !== 'string' ||
    typeof value.mediaStatus !== 'string' ||
    !Array.isArray(value.seasons)
  ) {
    return false;
  }
  return value.seasons.every((s) => typeof s === 'number');
}

function unwrapMediaRequestRecord(payload: unknown): SeerrRequestRecord | null {
  if (isSeerrRequestRecord(payload)) return payload;
  if (isRecord(payload) && isSeerrRequestRecord(payload.record)) return payload.record;
  return null;
}

interface MusicDetailPayload {
  readonly kind: string;
  readonly id: string;
  readonly title: string;
  readonly artist?: string | null;
}

function isMusicDetailPayload(value: unknown): value is MusicDetailPayload {
  if (!isRecord(value)) return false;
  if (typeof value.kind !== 'string' || typeof value.id !== 'string' || typeof value.title !== 'string') {
    return false;
  }
  if (value.artist !== undefined && value.artist !== null && typeof value.artist !== 'string') {
    return false;
  }
  return true;
}

function unwrapMusicDetail(payload: unknown): MusicDetailPayload | null {
  if (isMusicDetailPayload(payload)) return payload;
  if (isRecord(payload) && isMusicDetailPayload(payload.detail)) return payload.detail;
  return null;
}

function isRecentRequestItemPayload(value: unknown): value is RecentRequestItem {
  if (!isRecord(value)) return false;
  if (
    typeof value.id !== 'string' ||
    typeof value.sourceId !== 'string' ||
    typeof value.domain !== 'string' ||
    typeof value.mediaType !== 'string' ||
    typeof value.title !== 'string' ||
    typeof value.status !== 'string' ||
    typeof value.createdAt !== 'string'
  ) {
    return false;
  }
  if (value.externalId !== null && typeof value.externalId !== 'string') return false;
  if (value.subtitle !== null && typeof value.subtitle !== 'string') return false;
  if (value.group !== null && !isRecord(value.group)) return false;
  if (value.book !== null && !isRecord(value.book)) return false;
  return true;
}

function unwrapRecentRequestItem(payload: unknown): RecentRequestItem | null {
  if (isRecentRequestItemPayload(payload)) return payload;
  if (isRecord(payload) && isRecentRequestItemPayload(payload.item)) return payload.item;
  return null;
}

function bookCoverFrom(payload: unknown): string | null {
  const candidate = isRecord(payload) && isRecord(payload.book) ? payload.book : payload;
  if (!isRecord(candidate)) return null;
  if (typeof candidate.coverUrl === 'string' && candidate.coverUrl.length > 0) {
    return candidate.coverUrl;
  }
  if (candidate.hasCover === true && typeof candidate.id === 'number') {
    return getBookCoverUrl(candidate.id, 'thumb');
  }
  return null;
}

function audiobookCoverFrom(payload: unknown): string | null {
  const candidate = isRecord(payload) && isRecord(payload.item) ? payload.item : payload;
  if (!isRecord(candidate)) return null;
  return typeof candidate.coverUrl === 'string' && candidate.coverUrl.length > 0
    ? candidate.coverUrl
    : null;
}

function firstAuthorFrom(target: TitleActionTarget): string | null {
  if (isRecord(target.payload) && isStringArray(target.payload.authors)) {
    const first = target.payload.authors[0];
    if (first !== undefined) {
      return first;
    }
  }
  return target.subtitle ?? null;
}

/**
 * Picks the active media issue provider (`seerr`, `ombi`, etc.) from context metadata:
 * 1. The configured `'media'`-domain issue provider in `ctx.issueProviders`
 * 2. The active `ctx.mediaBackend.id`
 * 3. Target integration if `'ombi'`
 * 4. Default `'seerr'`
 */
export function resolveMediaIssueProvider(
  target: TitleActionTarget,
  ctx?: Pick<TitleActionContext, 'issueProviders' | 'mediaBackend'>,
): string {
  const fromIssueProviders = ctx?.issueProviders.find(
    (p) => p.domain === 'media' && p.capabilities.create === true,
  )?.id;
  if (fromIssueProviders) {
    return fromIssueProviders;
  }
  if (ctx?.mediaBackend?.id) {
    return ctx.mediaBackend.id;
  }
  if (target.integration === 'ombi') {
    return 'ombi';
  }
  return 'seerr';
}

function isMediaIntegrationTarget(target: TitleActionTarget, detail: MediaDetailPayload | null): boolean {
  if (target.integration === 'seerr' || target.integration === 'ombi' || target.integration === 'media') {
    return true;
  }
  return detail !== null && (target.kind === 'movie' || target.kind === 'tv');
}

/**
 * Resolves a `ReportIssueDescriptor` (or disabled reason) for a `TitleActionTarget`
 * using the canonical builders in `issuesRegistry.ts` and the active media issue provider.
 */
export function resolveReportIssueTarget(
  target: TitleActionTarget,
  ctx?: Pick<TitleActionContext, 'issueProviders' | 'mediaBackend'>,
): RequestIssueTarget {
  if (target.kind === 'request') {
    const reqItem = unwrapRecentRequestItem(target.payload);
    if (reqItem !== null) {
      if (reqItem.domain === 'media') {
        const provider = resolveMediaIssueProvider(target, ctx);
        return buildRequestIssueReport(reqItem, provider);
      }
      return buildRequestIssueReport(reqItem);
    }
  }

  if (target.kind === 'media-request') {
    const record = unwrapMediaRequestRecord(target.payload);
    if (record !== null) {
      if (record.mediaId > 0) {
        const provider = resolveMediaIssueProvider(target, ctx);
        return {
          descriptor: buildMediaReport(
            provider,
            record.mediaId,
            record.title,
            record.mediaType,
            record.mediaType === 'tv' ? record.seasons.map((number) => ({ number })) : undefined,
          ),
        };
      }
      return { descriptor: null, unavailableReason: SEERR_ISSUE_UNAVAILABLE_REASON };
    }
  }

  const mediaDetail = unwrapMediaDetail(target.payload);
  if (mediaDetail !== null && isMediaIntegrationTarget(target, mediaDetail)) {
    const provider = resolveMediaIssueProvider(target, ctx);
    const mediaDbId = mediaDetail.mediaDbId;
    if (provider === 'seerr') {
      if (typeof mediaDbId === 'number' && mediaDbId > 0) {
        return {
          descriptor: buildMediaReport(
            provider,
            mediaDbId,
            mediaDetail.title,
            mediaDetail.mediaType,
            mediaDetail.seasons,
          ),
        };
      }
      return { descriptor: null, unavailableReason: SEERR_ISSUE_UNAVAILABLE_REASON };
    }

    // Ombi (and non-Seerr media backends) omit Seerr's internal `mediaDbId` and key issues by TMDB `id`.
    const fallbackId =
      typeof mediaDbId === 'number' && mediaDbId > 0
        ? mediaDbId
        : typeof mediaDetail.id === 'number' && mediaDetail.id > 0
          ? mediaDetail.id
          : null;
    if (fallbackId !== null) {
      return {
        descriptor: buildMediaReport(
          provider,
          fallbackId,
          mediaDetail.title,
          mediaDetail.mediaType,
          mediaDetail.seasons,
        ),
      };
    }
    return { descriptor: null, unavailableReason: SEERR_ISSUE_UNAVAILABLE_REASON };
  }

  if (target.integration === 'calibre-web' && target.kind === 'book') {
    return {
      descriptor: buildBookReport(
        'book',
        target.id,
        target.title,
        firstAuthorFrom(target),
        bookCoverFrom(target.payload),
      ),
    };
  }

  if (target.integration === 'audiobookshelf' && target.kind === 'audiobook') {
    return {
      descriptor: buildBookReport(
        'audiobook',
        target.id,
        target.title,
        firstAuthorFrom(target),
        audiobookCoverFrom(target.payload),
      ),
    };
  }

  if (target.integration === 'trackseerr') {
    const musicDetail = unwrapMusicDetail(target.payload);
    if (musicDetail !== null) {
      return {
        descriptor: buildMusicDetailReport(musicDetail),
      };
    }
  }

  return { descriptor: null };
}

/**
 * Built-in `report-issue` title action adapter.
 * Surfaces: `window`, `row-tools`.
 * Unsupported policy: hidden when `issues` feature or CSRF token is absent or no issue target exists;
 * disabled with reason when the title is not yet reportable (e.g. Seerr title without a library `mediaDbId`).
 */
export const reportIssueAdapter: TitleActionAdapter = {
  id: 'report-issue',
  requiresAnyFeature: ['issues'],

  matches(target: TitleActionTarget): boolean {
    const resolved = resolveReportIssueTarget(target);
    return resolved.descriptor !== null || resolved.unavailableReason !== undefined;
  },

  resolve(target: TitleActionTarget, ctx: TitleActionContext): readonly TitleActionItem[] {
    if (!ctx.csrfToken) {
      return [];
    }
    const resolved = resolveReportIssueTarget(target, ctx);
    if (resolved.descriptor !== null) {
      const descriptor = resolved.descriptor;
      return [
        {
          id: 'report-issue',
          label: 'Report issue',
          ariaLabel: 'Report issue',
          icon: AlertTriangle,
          variant: 'default',
          availability: { state: 'enabled' },
          surfaces: REPORT_ISSUE_SURFACES,
          group: 'tool',
          priority: 50,
          onRun: () => {
            ctx.openReportIssue(descriptor);
          },
        },
      ];
    }
    if (resolved.unavailableReason !== undefined) {
      return [
        {
          id: 'report-issue',
          label: 'Report issue',
          ariaLabel: 'Report issue',
          icon: AlertTriangle,
          variant: 'default',
          availability: { state: 'disabled', reason: resolved.unavailableReason },
          surfaces: REPORT_ISSUE_SURFACES,
          group: 'tool',
          priority: 50,
        },
      ];
    }
    return [];
  },
};

export const adapter: TitleActionAdapter = reportIssueAdapter;
