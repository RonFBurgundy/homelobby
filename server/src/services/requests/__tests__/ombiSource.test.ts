import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '@homelobby/shared';
import type { OmbiClient, OmbiRequest } from '../../../providers/ombi.js';
import { createOmbiRequestSource } from '../sources/ombi.js';

const admin: AuthUser = {
  id: 1,
  plexUserId: '9004',
  authProvider: 'plex',
  subject: 'plex:9004',
  username: 'boss',
  email: null,
  thumb: null,
  role: 'admin',
};

const pending: OmbiRequest = {
  id: 10,
  mediaType: 'movie',
  tmdbId: 603,
  title: 'The Matrix',
  posterUrl: null,
  releaseDate: null,
  requestedAt: '2026-01-01T00:00:00Z',
  approved: false,
  available: false,
  denied: false,
  partlyAvailable: false,
  ownerId: 'u-alice',
  ownerName: 'alice',
  seasons: [],
};

describe('Ombi request source', () => {
  it('logs a failed viewer lookup and still returns the admin feed with cancel rights', async () => {
    const ombi: Pick<OmbiClient, 'listRequests' | 'lookupUser'> = {
      listRequests: async () => [pending],
      lookupUser: async () => {
        throw new Error('users endpoint down');
      },
    };
    const warn = vi.fn();
    const source = createOmbiRequestSource({ ombi: ombi as OmbiClient });

    const items = await source.listRecent({
      viewer: admin,
      allUsers: true,
      take: 10,
      log: { warn },
    });

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ requestedByViewer: false, canCancel: true });
    expect(warn).toHaveBeenCalledWith({ err: 'users endpoint down' }, expect.any(String));
  });
});
