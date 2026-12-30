import type { AudiobookItem, PersonCredit, PersonRole } from '@homelobby/shared';
import { authorDisplayName, authorMatchKey, splitAuthors } from '../../../providers/authorNames.js';
import type { AudiobookLibrarySource } from '../../bookLibrary/types.js';
import type { PersonSource, PersonSourceHit, PersonSourcePage } from '../types.js';
import { getAudiobookLibraryIndex } from './audiobookIndex.js';

export const NARRATOR_SOURCE_ID = 'audiobook-narrators';

const MAX_HITS = 5;
const MAX_KNOWN_FOR = 2;
const MAX_NAME_LENGTH = 200;
/** The People contract caps ids at 300 characters. */
const MAX_ID_LENGTH = 300;
const ROLES: readonly PersonRole[] = ['narrator'];

export interface CreateNarratorPersonSourceOptions {
  readonly audiobooks: () => AudiobookLibrarySource | undefined;
}

function parseYear(value: string | null): number | null {
  const match = /^\d{4}/.exec(value ?? '');
  return match ? Number(match[0]) : null;
}

function safeImageUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  if (value.startsWith('/api/') && !value.startsWith('//')) return value;
  return value.startsWith('https://') ? value : null;
}

function nameMatchesQuery(name: string, query: string): boolean {
  const queryParts = authorMatchKey(query)
    .split(' ')
    .filter((part) => part.length > 0);
  if (queryParts.length === 0) return false;
  const words = authorMatchKey(name).split(' ');
  return queryParts.every((part) => words.some((word) => word.startsWith(part)));
}

function audiobookCredit(item: AudiobookItem): PersonCredit {
  return {
    ref: { provider: 'audiobookshelf', kind: 'audiobook', id: item.id },
    title: item.title,
    subtitle: item.seriesName,
    imageUrl: safeImageUrl(item.coverUrl),
    year: parseYear(item.publishedYear),
    mediaType: 'audiobook',
    availability: 'available',
    role: 'narrator',
    seed: item,
  };
}

async function listSourceAudiobooks(
  source: AudiobookLibrarySource,
  query: string,
): Promise<AudiobookItem[]> {
  const [found, all] = await Promise.all([
    source.listAudiobooks({ q: query }).then((res) => res.items),
    source.listItemsPage ? getAudiobookLibraryIndex(source) : Promise.resolve([]),
  ]);
  return [...new Map([...found, ...all].map((item) => [item.id, item])).values()];
}

/**
 * People adapter for audiobook narrators backed by the active audiobook library source.
 */
export function createNarratorPersonSource(
  options: CreateNarratorPersonSourceOptions,
): PersonSource {
  return {
    id: NARRATOR_SOURCE_ID,
    label: 'Audiobook Narrators',
    roles: ROLES,
    featureIds: ['audiobooks'],

    isConfigured(): boolean {
      return options.audiobooks()?.isAvailable() === true;
    },

    async search(_viewer, query): Promise<PersonSourceHit[]> {
      const source = options.audiobooks();
      if (!source || !source.isAvailable()) return [];

      const items = await listSourceAudiobooks(source, query);
      const grouped = new Map<string, { id: string; name: string; titles: string[] }>();

      for (const item of items) {
        for (const rawNarrator of splitAuthors(item.narrators)) {
          const name = authorDisplayName(rawNarrator);
          const key = authorMatchKey(name);
          if (key.length === 0 || name.length > MAX_NAME_LENGTH || !nameMatchesQuery(name, query)) {
            continue;
          }
          let entry = grouped.get(key);
          if (!entry) {
            if (grouped.size >= MAX_HITS) continue;
            const id = encodeURIComponent(name);
            if (id.length > MAX_ID_LENGTH) continue;
            entry = { id, name, titles: [] };
            grouped.set(key, entry);
          }
          if (entry.titles.length < MAX_KNOWN_FOR && !entry.titles.includes(item.title)) {
            entry.titles.push(item.title);
          }
        }
      }

      return [...grouped.values()].map((entry) => ({
        id: entry.id,
        name: entry.name,
        imageUrl: null,
        roles: ['narrator'],
        knownFor: entry.titles.join(', ') || null,
        openRef: null,
      }));
    },

    async getPerson(_viewer, rawId): Promise<PersonSourcePage | null> {
      const source = options.audiobooks();
      if (!source || !source.isAvailable()) return null;

      let decoded = rawId;
      try {
        decoded = decodeURIComponent(rawId);
      } catch {
        // The router may already have decoded a name that contains a literal "%".
        decoded = rawId;
      }
      const name = authorDisplayName(decoded);
      const key = authorMatchKey(name);
      if (key.length === 0 || name.length > MAX_NAME_LENGTH) return null;

      const items = await listSourceAudiobooks(source, name);
      const credits = items
        .filter((item) => splitAuthors(item.narrators).some((n) => authorMatchKey(n) === key))
        .map(audiobookCredit);

      if (credits.length === 0) return null;

      return {
        id: encodeURIComponent(name),
        name,
        imageUrl: null,
        bio: null,
        facts: [],
        roles: ['narrator'],
        rows: [
          {
            key: 'in-library',
            title: 'In your library',
            credits,
          },
        ],
        links: [],
      };
    },
  };
}
