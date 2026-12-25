import type {
  AuthUser,
  TrackseerrConcertLocation,
  TrackseerrConcertShow,
  TrackseerrConcertsResponse,
  TrackseerrPlaceSuggestion,
  TrackseerrStoreLink,
  TrackseerrStoreLinksResponse,
} from '@homelobby/shared';
import { TrackseerrHttpError } from './errors.js';
import { asHttpUrl, asNum, asStr } from './normalize/common.js';
import type { TrackseerrContext } from './transport.js';

const MAX_CALENDAR_BYTES = 256 * 1024;

function normalizeConcertLocation(
  raw: Record<string, unknown> | null | undefined,
): TrackseerrConcertLocation {
  return {
    city: asStr(raw?.['city']),
    region: asStr(raw?.['region']),
    countryCode: asStr(raw?.['country_code'] ?? raw?.['countryCode']),
    latitude: asNum(raw?.['latitude']),
    longitude: asNum(raw?.['longitude']),
    radiusKm: asNum(raw?.['radius_km'] ?? raw?.['radiusKm']),
    label: asStr(raw?.['label']),
  };
}

function normalizeConcertShow(raw: Record<string, unknown>): TrackseerrConcertShow {
  return {
    id: String(raw['id'] ?? ''),
    name: String(raw['name'] ?? ''),
    artistName: asStr(raw['artist_name'] ?? raw['artistName']),
    localDate: asStr(raw['local_date'] ?? raw['localDate']),
    startsAt: asStr(raw['starts_at'] ?? raw['startsAt']),
    venueName: asStr(raw['venue_name'] ?? raw['venueName']),
    city: asStr(raw['city']),
    region: asStr(raw['region']),
    countryCode: asStr(raw['country_code'] ?? raw['countryCode']),
    distanceKm: asNum(raw['distance_km'] ?? raw['distanceKm']),
    ticketUrl: asHttpUrl(raw['ticket_url'] ?? raw['ticketUrl']),
    imageUrl: asStr(raw['image_url'] ?? raw['imageUrl']),
    saved: Boolean(raw['saved']),
  };
}

export function createTrackseerrConcerts(ctx: TrackseerrContext) {
  async function getConcertLocation(user?: AuthUser): Promise<TrackseerrConcertLocation | null> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return null;
    }
    const payload = await ctx.requestJson<Record<string, unknown>>(
      ctx.resolveUser(user),
      '/api/account/location',
    );
    return normalizeConcertLocation(payload);
  }

  async function updateConcertLocation(
    loc: {
      readonly city: string;
      readonly region?: string | null;
      readonly countryCode?: string | null;
      readonly latitude: number;
      readonly longitude: number;
      readonly radiusKm?: number;
    },
    user?: AuthUser,
  ): Promise<TrackseerrConcertLocation> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const body: Record<string, unknown> = {
      city: loc.city,
      latitude: loc.latitude,
      longitude: loc.longitude,
    };
    if (loc.region !== undefined) {
      body['region'] = loc.region;
    }
    if (loc.countryCode !== undefined) {
      body['country_code'] = loc.countryCode;
    }
    if (loc.radiusKm !== undefined) {
      body['radius_km'] = loc.radiusKm;
    }

    const payload = await ctx.requestJson<Record<string, unknown>>(
      ctx.resolveUser(user),
      '/api/account/location',
      {
        method: 'PUT',
        body,
      },
    );
    return normalizeConcertLocation(payload);
  }

  async function deleteConcertLocation(user?: AuthUser): Promise<{ readonly ok: true }> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    await ctx.requestJson<unknown>(ctx.resolveUser(user), '/api/account/location', {
      method: 'DELETE',
    });
    return { ok: true };
  }

  async function searchConcertLocations(
    query: string,
    user?: AuthUser,
  ): Promise<TrackseerrPlaceSuggestion[]> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return [];
    }
    const q = query.trim();
    if (!q) {
      return [];
    }
    const payload = await ctx.requestJson<
      | { readonly items?: Record<string, unknown>[]; readonly results?: Record<string, unknown>[] }
      | Record<string, unknown>[]
    >(ctx.resolveUser(user), '/api/account/location/search', {
      searchParams: { q },
    });
    const rawList = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.items)
        ? payload.items
        : Array.isArray(payload?.results)
          ? payload.results
          : [];
    return rawList
      .map((item) => ({
        label: String(item['label'] ?? item['city'] ?? ''),
        city: String(item['city'] ?? ''),
        region: asStr(item['region']),
        countryCode: asStr(item['country_code'] ?? item['countryCode']),
        latitude: asNum(item['latitude']) ?? 0,
        longitude: asNum(item['longitude']) ?? 0,
      }))
      .filter((item) => item.city.length > 0 || item.label.length > 0);
  }

  async function getConcertsNearMe(user?: AuthUser): Promise<TrackseerrConcertsResponse> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return { configured: false, items: [] };
    }
    const payload = await ctx.requestJson<{
      readonly items?: Record<string, unknown>[];
      readonly location_configured?: boolean;
      readonly locationConfigured?: boolean;
    }>(ctx.resolveUser(user), '/api/concerts/near-me');
    const items = Array.isArray(payload?.items)
      ? payload.items.map(normalizeConcertShow).filter((s) => s.id.length > 0)
      : [];
    const locationConfigured = payload?.locationConfigured ?? payload?.location_configured;
    return {
      configured: true,
      items,
      ...(typeof locationConfigured === 'boolean' ? { locationConfigured } : {}),
    };
  }

  async function getSavedConcerts(user?: AuthUser): Promise<TrackseerrConcertsResponse> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return { configured: false, items: [] };
    }
    const payload = await ctx.requestJson<{ readonly items?: Record<string, unknown>[] }>(
      ctx.resolveUser(user),
      '/api/concerts/saved',
    );
    const items = Array.isArray(payload?.items)
      ? payload.items.map(normalizeConcertShow).filter((s) => s.id.length > 0)
      : [];
    return { configured: true, items };
  }

  async function listArtistConcerts(
    name: string,
    user?: AuthUser,
  ): Promise<TrackseerrConcertsResponse> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return { configured: false, items: [] };
    }
    const payload = await ctx.requestJson<{
      readonly items?: Record<string, unknown>[];
      readonly location_configured?: boolean;
      readonly locationConfigured?: boolean;
    }>(ctx.resolveUser(user), '/api/concerts/artist', { searchParams: { name } });
    const items = Array.isArray(payload?.items)
      ? payload.items.map(normalizeConcertShow).filter((s) => s.id.length > 0)
      : [];
    const locationConfigured = payload?.locationConfigured ?? payload?.location_configured;
    return {
      configured: true,
      items,
      ...(typeof locationConfigured === 'boolean' ? { locationConfigured } : {}),
    };
  }

  async function fetchShowCalendar(
    eventId: string,
    user?: AuthUser,
  ): Promise<{ readonly body: string; readonly filename: string }> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const safeId = ctx.assertSafePathId(eventId, 'event ID');
    const response = await ctx.requestRaw(
      ctx.resolveUser(user),
      `/api/concerts/${encodeURIComponent(safeId)}/calendar.ics`,
    );
    if (!response.ok) {
      throw new TrackseerrHttpError(
        response.status,
        `TrackSeerr API error: HTTP ${response.status}`,
      );
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().startsWith('text/calendar')) {
      throw new Error('TrackSeerr calendar response was not text/calendar');
    }
    const declared = Number(response.headers.get('content-length') ?? '0');
    if (Number.isFinite(declared) && declared > MAX_CALENDAR_BYTES) {
      throw new Error('TrackSeerr calendar response too large');
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_CALENDAR_BYTES) {
      throw new Error('TrackSeerr calendar response too large');
    }
    const filename = safeId
      .replace(/[^A-Za-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 80);
    return {
      body: new TextDecoder('utf-8').decode(bytes),
      filename: `${filename.length > 0 ? filename : 'show'}.ics`,
    };
  }

  async function getStoreLinks(
    params: {
      readonly artist?: string;
      readonly album?: string;
      readonly releaseGroupMbid?: string;
      readonly artistMbid?: string;
    },
    user?: AuthUser,
  ): Promise<TrackseerrStoreLinksResponse> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return { links: [] };
    }
    const searchParams: Record<string, string> = {};
    if (params.artist !== undefined && params.artist.length > 0) {
      searchParams['artist'] = params.artist;
    }
    if (params.album !== undefined && params.album.length > 0) {
      searchParams['album'] = params.album;
    }
    if (params.releaseGroupMbid !== undefined && params.releaseGroupMbid.length > 0) {
      searchParams['release_group_mbid'] = params.releaseGroupMbid;
    }
    if (params.artistMbid !== undefined && params.artistMbid.length > 0) {
      searchParams['artist_mbid'] = params.artistMbid;
    }
    const payload = await ctx.requestJson<{ readonly links?: Record<string, unknown>[] }>(
      ctx.resolveUser(user),
      '/api/store-links',
      { searchParams },
    );
    const links: TrackseerrStoreLink[] = [];
    for (const raw of Array.isArray(payload?.links) ? payload.links : []) {
      const url = asStr(raw['url']);
      if (url === null) {
        continue;
      }
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        continue;
      }
      if (parsed.protocol !== 'https:') {
        continue;
      }
      const store = String(raw['store'] ?? '');
      links.push({
        store,
        label: String(raw['label'] ?? store),
        url: parsed.toString(),
        kind: raw['kind'] === 'direct' ? 'direct' : 'search',
        listen: raw['listen'] === true,
      });
    }
    return { links };
  }

  async function saveConcert(eventId: string, user?: AuthUser): Promise<{ readonly ok: true }> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const safeId = ctx.assertSafePathId(eventId, 'event ID');
    await ctx.requestJson<unknown>(
      ctx.resolveUser(user),
      `/api/concerts/saved/${encodeURIComponent(safeId)}`,
      { method: 'PUT' },
    );
    return { ok: true };
  }

  async function unsaveConcert(eventId: string, user?: AuthUser): Promise<{ readonly ok: true }> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }
    const safeId = ctx.assertSafePathId(eventId, 'event ID');
    await ctx.requestJson<unknown>(
      ctx.resolveUser(user),
      `/api/concerts/saved/${encodeURIComponent(safeId)}`,
      { method: 'DELETE' },
    );
    return { ok: true };
  }

  return {
    getConcertLocation,
    updateConcertLocation,
    deleteConcertLocation,
    searchConcertLocations,
    getConcertsNearMe,
    getSavedConcerts,
    listArtistConcerts,
    fetchShowCalendar,
    getStoreLinks,
    saveConcert,
    unsaveConcert,
  };
}
