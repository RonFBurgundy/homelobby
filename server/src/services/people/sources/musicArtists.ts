import type { PersonRole } from '@homelobby/shared';
import type { MusicRequestProvider } from '../../../providers/types.js';
import type { PersonSource, PersonSourceHit, PersonSourcePage } from '../types.js';

export type MusicArtistPersonProvider = Pick<
  MusicRequestProvider,
  'isConfigured' | 'searchUnified'
>;

export interface CreateMusicArtistPersonSourceOptions {
  readonly id: string;
  readonly label: string;
  readonly provider: MusicArtistPersonProvider;
  readonly featureIds?: readonly string[];
}

const MAX_HITS = 5;
const MAX_ID_LENGTH = 300;
const ROLES: readonly PersonRole[] = ['artist'];

function safeImageUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.startsWith('/api/') && !value.startsWith('//')) return value;
  return value.startsWith('https://') ? value : null;
}

/**
 * People adapter for music artists backed by TrackSeerr unified search. Hits link directly to
 * the TrackSeerr artist window via `openRef`, so `getPerson` always returns null.
 */
export function createMusicArtistPersonSource(
  options: CreateMusicArtistPersonSourceOptions,
): PersonSource {
  const { id, label, provider, featureIds } = options;

  return {
    id,
    label,
    roles: ROLES,
    ...(featureIds ? { featureIds } : {}),

    isConfigured(): boolean {
      return provider.isConfigured;
    },

    async search(viewer, query): Promise<PersonSourceHit[]> {
      if (!provider.isConfigured || query.trim().length === 0) {
        return [];
      }
      const res = await provider.searchUnified(viewer, query);
      const hits: PersonSourceHit[] = [];
      for (const item of res.artists) {
        if (hits.length >= MAX_HITS) break;
        const name = item.title.trim();
        if (name.length === 0 || item.id.length === 0 || item.id.length > MAX_ID_LENGTH) {
          continue;
        }
        hits.push({
          id: item.id,
          name,
          imageUrl: safeImageUrl(item.coverUrl),
          roles: ['artist'],
          knownFor: null,
          openRef: { provider: 'trackseerr', kind: 'artist', id: item.id },
        });
      }
      return hits;
    },

    async getPerson(): Promise<PersonSourcePage | null> {
      return null;
    },
  };
}
