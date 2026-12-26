import { ExternalLink } from 'lucide-react';
import type { TitleLinkTarget } from '@homelobby/shared';
import type { TitleActionAdapter, TitleActionContext, TitleActionItem, TitleActionTarget } from '../types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const MUSIC_LIBRARY_KIND_PREFIX = 'music-library-';

/** Library targets carry `<sourceId>:<id>` composite ids and `music-library-<kind>` kinds; the endpoint wants raw ones. */
function normalize(integration: string, kind: string, id: string): TitleLinkTarget {
  const prefix = `${integration}:`;
  return {
    integration,
    kind: kind.startsWith(MUSIC_LIBRARY_KIND_PREFIX) ? kind.slice(MUSIC_LIBRARY_KIND_PREFIX.length) : kind,
    id: id.startsWith(prefix) ? id.slice(prefix.length) : id,
  };
}

function mediaTypeOf(value: unknown): 'movie' | 'tv' | null {
  return value === 'movie' || value === 'tv' ? value : null;
}

/**
 * Maps an action target to the `(integration, kind, id)` triple the title-links endpoint understands.
 * Request rows resolve through the media title they stand for; the server decides what is linkable.
 */
export function titleLinkTargetFor(target: TitleActionTarget): TitleLinkTarget | null {
  if (target.linkRef !== undefined) {
    return target.linkRef;
  }
  const payload = target.payload;
  if (target.kind === 'media-request') {
    const record = isRecord(payload) && isRecord(payload.record) ? payload.record : null;
    const mediaType = record === null ? null : mediaTypeOf(record.mediaType);
    if (record === null || mediaType === null || typeof record.mediaId !== 'number' || record.mediaId <= 0) {
      return null;
    }
    return { integration: target.integration, kind: mediaType, id: String(record.mediaId) };
  }
  if (target.kind === 'request') {
    const item = isRecord(payload) && isRecord(payload.item) ? payload.item : isRecord(payload) ? payload : null;
    if (
      item === null ||
      item.domain !== 'media' ||
      typeof item.sourceId !== 'string' ||
      typeof item.externalId !== 'string' ||
      !/^\d+$/.test(item.externalId)
    ) {
      return null;
    }
    return {
      integration: item.sourceId,
      kind: item.mediaType === 'tv' ? 'tv' : 'movie',
      id: item.externalId,
    };
  }
  if (target.id.trim() === '') {
    return null;
  }
  return normalize(target.integration, target.kind, target.id);
}

/**
 * Launch link into the app that holds the title (Jellyfin, Navidrome, Calibre-Web, ...). The server's
 * title-links registry decides which integration/kind pairs are linkable and which the viewer may reach;
 * this adapter only asks, so it carries no per-integration knowledge. Hidden until a link resolves.
 */
export const openInAppAdapter: TitleActionAdapter = {
  id: 'open-in-app',

  matches(target: TitleActionTarget): boolean {
    return titleLinkTargetFor(target) !== null;
  },

  resolve(target: TitleActionTarget, ctx: TitleActionContext): readonly TitleActionItem[] {
    const linkTarget = titleLinkTargetFor(target);
    if (linkTarget === null) {
      return [];
    }
    const link = ctx.titleLinks.get(linkTarget);
    if (link === null || link.url === null) {
      return [];
    }
    const label = link.label ?? 'Open in app';
    return [
      {
        id: 'open-in-app',
        label,
        ariaLabel: label,
        icon: ExternalLink,
        variant: 'accent',
        availability: { state: 'enabled' },
        surfaces: ['window', 'row-tools'],
        priority: 10,
        href: link.url,
        external: true,
      },
    ];
  },
};

export const adapter: TitleActionAdapter = openInAppAdapter;
