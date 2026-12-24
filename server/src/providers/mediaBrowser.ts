import { z } from 'zod';

/**
 * Pieces Jellyfin and Emby share (Jellyfin forked Emby, so user DTOs, library items and id formats match).
 * Only the whitelisted fields Home Lobby uses are parsed; `Path` and every other upstream field are dropped here.
 */

const PolicySchema = z.object({
  IsAdministrator: z.boolean().optional().default(false),
  IsDisabled: z.boolean().optional().default(false),
  IsHidden: z.boolean().optional().default(false),
});

export const MediaBrowserUserDtoSchema = z.object({
  Id: z.string().min(1).max(64),
  Name: z.string().min(1).max(256),
  Policy: PolicySchema.optional(),
});

export const MediaBrowserAuthenticationResultSchema = z.object({
  User: MediaBrowserUserDtoSchema,
  AccessToken: z.string().min(1),
  ServerId: z.string().min(1).max(64),
});

export const MediaBrowserSystemInfoSchema = z.object({
  Id: z.string().min(1).max(64),
  ServerName: z.string().max(256).optional(),
  Version: z.string().max(64).optional(),
});

const LibraryItemSchema = z.object({
  Id: z.string().min(1).max(64),
  Name: z.string().min(1).max(500),
  Type: z.string().min(1).max(64),
  ProductionYear: z.number().int().optional(),
  AlbumArtist: z.string().max(500).optional(),
  ProviderIds: z.record(z.string(), z.string().nullable()).optional(),
});

const LibraryPageSchema = z.object({
  Items: z.array(z.unknown()),
  TotalRecordCount: z.number().int().nonnegative(),
});

export type MediaBrowserLibraryItemType = 'Movie' | 'Series' | 'MusicAlbum';

export interface MediaBrowserLibraryItem {
  /** Lowercase hex id without dashes. */
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly year: number | null;
  readonly albumArtist: string | null;
  /** Provider id map with lowercase keys (`tmdb`, `tvdb`, `imdb`, `musicbrainzalbum`, ...) and trimmed non-empty values. */
  readonly providerIds: Readonly<Record<string, string>>;
}

export interface MediaBrowserLibraryPage {
  readonly items: readonly MediaBrowserLibraryItem[];
  readonly totalRecordCount: number;
}

export interface MediaBrowserUser {
  /** Lowercase hex id without dashes, stable across renames. */
  readonly id: string;
  readonly name: string;
  readonly isAdministrator: boolean;
  readonly isDisabled: boolean;
  readonly isHidden: boolean;
}

export interface MediaBrowserSession {
  readonly user: MediaBrowserUser;
  /** The caller's own access token. Use it only to log the session out; never store or log it. */
  readonly accessToken: string;
  readonly serverId: string;
}

export interface MediaBrowserSystemInfo {
  readonly serverId: string;
  readonly serverName: string | null;
  readonly version: string | null;
}

export interface MediaBrowserLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

/** Ids are GUIDs; some endpoints dash them and others do not. */
export function normalizeMediaBrowserId(id: string): string {
  return id.replace(/-/g, '').toLowerCase();
}

export function toMediaBrowserUser(dto: z.infer<typeof MediaBrowserUserDtoSchema>): MediaBrowserUser {
  return {
    id: normalizeMediaBrowserId(dto.Id),
    name: dto.Name,
    isAdministrator: dto.Policy?.IsAdministrator ?? false,
    isDisabled: dto.Policy?.IsDisabled ?? false,
    isHidden: dto.Policy?.IsHidden ?? false,
  };
}

/** Parses a `/Users` payload, skipping (and counting) malformed entries. Throws when it is not an array. */
export function parseMediaBrowserUserList(
  payload: unknown,
  label: string,
  logger?: MediaBrowserLogger,
): MediaBrowserUser[] {
  if (!Array.isArray(payload)) {
    throw new Error(`${label} returned an unexpected user list`);
  }
  const users: MediaBrowserUser[] = [];
  let skipped = 0;
  for (const entry of payload) {
    const parsed = MediaBrowserUserDtoSchema.safeParse(entry);
    if (parsed.success) {
      users.push(toMediaBrowserUser(parsed.data));
    } else {
      skipped += 1;
    }
  }
  if (skipped > 0) {
    logger?.warn({ skipped }, `Skipped malformed ${label} user entries`);
  }
  return users;
}

/** Parses an `/Items` page into the indexed whitelist. Throws when the page envelope is malformed. */
export function parseMediaBrowserLibraryPage(
  payload: unknown,
  label: string,
  logger?: MediaBrowserLogger,
): MediaBrowserLibraryPage {
  const page = LibraryPageSchema.safeParse(payload);
  if (!page.success) {
    throw new Error(`${label} returned an unexpected library page`);
  }
  const items: MediaBrowserLibraryItem[] = [];
  let skipped = 0;
  for (const entry of page.data.Items) {
    const parsed = LibraryItemSchema.safeParse(entry);
    if (!parsed.success) {
      skipped += 1;
      continue;
    }
    const providerIds: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed.data.ProviderIds ?? {})) {
      const trimmed = value?.trim() ?? '';
      if (trimmed.length > 0) providerIds[key.toLowerCase()] = trimmed;
    }
    const albumArtist = parsed.data.AlbumArtist?.trim() ?? '';
    items.push({
      id: normalizeMediaBrowserId(parsed.data.Id),
      name: parsed.data.Name,
      type: parsed.data.Type,
      year: parsed.data.ProductionYear ?? null,
      albumArtist: albumArtist.length > 0 ? albumArtist : null,
      providerIds,
    });
  }
  if (skipped > 0) {
    logger?.warn({ skipped }, `Skipped malformed ${label} library items`);
  }
  return { items, totalRecordCount: page.data.TotalRecordCount };
}

export function validatePageWindow(startIndex: number, limit: number, label: string): void {
  if (!Number.isSafeInteger(startIndex) || startIndex < 0 || !Number.isSafeInteger(limit) || limit < 1) {
    throw new Error(`Invalid ${label} library page window`);
  }
}
