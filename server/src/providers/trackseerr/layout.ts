import type {
  AuthUser,
  MusicLayoutResponse,
  UpdateMusicLayoutRequest,
} from '@homelobby/shared';
import {
  normalizeLayoutRows,
  type RawTrackseerrLayoutResponse,
  type RawTrackseerrLayoutRow,
} from './normalize/layout.js';
import type { TrackseerrContext } from './transport.js';

export function createTrackseerrLayout(ctx: TrackseerrContext) {
  async function getLayout(user: AuthUser): Promise<MusicLayoutResponse> {
    if (!ctx.isConfigured || ctx.isUnlinked(user)) {
      return {
        configured: false,
        rows: [],
      };
    }

    const payload = await ctx.requestJson<
      RawTrackseerrLayoutResponse | RawTrackseerrLayoutRow[]
    >(user, '/api/discovery/for-me/layout');

    return {
      configured: true,
      rows: normalizeLayoutRows(payload),
    };
  }

  async function updateLayout(
    user: AuthUser,
    input: UpdateMusicLayoutRequest,
  ): Promise<MusicLayoutResponse> {
    if (!ctx.isConfigured) {
      throw new Error('TrackSeerr is not configured');
    }

    const payload = await ctx.requestJson<
      RawTrackseerrLayoutResponse | RawTrackseerrLayoutRow[]
    >(user, '/api/discovery/for-me/layout', {
      method: 'PUT',
      body: { rows: input.rows },
    });

    return {
      configured: true,
      rows: normalizeLayoutRows(payload),
    };
  }

  return {
    getLayout,
    updateLayout,
  };
}
