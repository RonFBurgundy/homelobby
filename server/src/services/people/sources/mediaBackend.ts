import type {
  MediaAvailabilityStatus,
  PersonCredit,
  PersonCreditAvailability,
  PersonFact,
  PersonRole,
  PersonRow,
} from '@homelobby/shared';
import type {
  MediaBackendPersonCastCredit,
  MediaBackendPersonCrewCredit,
  MediaRequestProvider,
} from '../../../providers/types.js';
import type { PersonSource, PersonSourceHit, PersonSourcePage } from '../types.js';

export type MediaBackendPersonProvider = Pick<
  MediaRequestProvider,
  'searchPeople' | 'getPersonCredits' | 'isConfigured'
>;

export interface CreateMediaBackendPersonSourceOptions {
  readonly id: string;
  readonly label: string;
  readonly provider: MediaBackendPersonProvider;
  readonly featureIds?: readonly string[];
}

const POSITIVE_INT_RE = /^[1-9]\d*$/;
const YEAR_RE = /^(\d{4})/;

const CREW_GROUP_MAP: Readonly<Record<string, 'director' | 'writer'>> = {
  director: 'director',
  writer: 'writer',
  screenplay: 'writer',
  creator: 'writer',
  novel: 'writer',
  story: 'writer',
};

function rolesFromDepartment(department: string | null | undefined): PersonRole[] {
  const normalized = department?.trim().toLowerCase() ?? '';
  if (normalized === 'acting') return ['actor'];
  if (normalized === 'directing') return ['director'];
  if (normalized === 'writing') return ['writer'];
  return ['actor'];
}

function parseYear(releaseDate: string | null): number | null {
  if (!releaseDate) return null;
  const match = YEAR_RE.exec(releaseDate);
  if (!match?.[1]) return null;
  const year = Number(match[1]);
  return Number.isInteger(year) ? year : null;
}

function mapAvailability(status: MediaAvailabilityStatus): PersonCreditAvailability {
  switch (status) {
    case 'available':
      return 'available';
    case 'partially_available':
      return 'partial';
    case 'pending':
    case 'processing':
      return 'requested';
    default:
      return 'requestable';
  }
}

function isInLibrary(availability: PersonCreditAvailability): boolean {
  return availability === 'available' || availability === 'partial';
}

function compareNewestFirst(a: PersonCredit, b: PersonCredit): number {
  return (b.year ?? -1) - (a.year ?? -1);
}

function compareLibraryThenNewest(a: PersonCredit, b: PersonCredit): number {
  const rankA = isInLibrary(a.availability) ? 0 : 1;
  const rankB = isInLibrary(b.availability) ? 0 : 1;
  if (rankA !== rankB) return rankA - rankB;
  return compareNewestFirst(a, b);
}

function isHttp404(err: unknown): boolean {
  return (
    err instanceof Error &&
    'status' in err &&
    (err as { readonly status?: unknown }).status === 404
  );
}

function mapCastCredit(item: MediaBackendPersonCastCredit): PersonCredit {
  const character =
    typeof item.character === 'string' && item.character.trim().length > 0
      ? item.character.trim()
      : null;
  return {
    ref: { provider: 'seerr', kind: item.mediaType, id: String(item.id) },
    title: item.title,
    subtitle: character,
    imageUrl: item.posterUrl,
    year: parseYear(item.releaseDate),
    mediaType: item.mediaType,
    availability: mapAvailability(item.status),
    role: 'actor',
  };
}

function crewGroupOf(job: string): 'director' | 'writer' | null {
  return CREW_GROUP_MAP[job.trim().toLowerCase()] ?? null;
}

function mapCrewCredit(
  item: MediaBackendPersonCrewCredit,
  group: 'director' | 'writer',
): PersonCredit {
  const rawSubtitle =
    typeof item.jobTitle === 'string' && item.jobTitle.trim().length > 0
      ? item.jobTitle.trim()
      : group === 'director'
        ? 'Director'
        : 'Writer';
  return {
    ref: { provider: 'seerr', kind: item.mediaType, id: String(item.id) },
    title: item.title,
    subtitle: rawSubtitle,
    imageUrl: item.posterUrl,
    year: parseYear(item.releaseDate),
    mediaType: item.mediaType,
    availability: mapAvailability(item.status),
    role: group,
  };
}

function buildFacts(person: {
  readonly birthday: string | null;
  readonly deathday: string | null;
  readonly placeOfBirth: string | null;
  readonly knownForDepartment: string | null;
}): PersonFact[] {
  const facts: PersonFact[] = [];
  const bornParts = [person.birthday, person.placeOfBirth].filter(
    (part): part is string => typeof part === 'string' && part.trim().length > 0,
  );
  if (bornParts.length > 0) {
    facts.push({ label: 'Born', value: bornParts.join(', ') });
  }
  if (person.deathday && person.deathday.trim().length > 0) {
    facts.push({ label: 'Died', value: person.deathday.trim() });
  }
  if (person.knownForDepartment && person.knownForDepartment.trim().length > 0) {
    facts.push({ label: 'Known for', value: person.knownForDepartment.trim() });
  }
  return facts;
}

/**
 * Generic People adapter over any media request backend that supports `searchPeople` and
 * `getPersonCredits`.
 */
export function createMediaBackendPersonSource(
  options: CreateMediaBackendPersonSourceOptions,
): PersonSource {
  const { id, label, provider, featureIds } = options;

  return {
    id,
    label,
    roles: ['actor', 'director', 'writer'],
    ...(featureIds ? { featureIds } : {}),

    isConfigured(): boolean {
      return (
        provider.isConfigured &&
        typeof provider.searchPeople === 'function' &&
        typeof provider.getPersonCredits === 'function'
      );
    },

    async search(_viewer, query): Promise<PersonSourceHit[]> {
      if (typeof provider.searchPeople !== 'function') {
        return [];
      }
      const hits = await provider.searchPeople(query);
      return hits.map((hit) => ({
        id: String(hit.id),
        name: hit.name,
        imageUrl: hit.profileUrl,
        roles: rolesFromDepartment(hit.knownForDepartment),
        knownFor: hit.knownFor.join(', ') || null,
        openRef: null,
      }));
    },

    async getPerson(_viewer, rawId): Promise<PersonSourcePage | null> {
      if (typeof provider.getPersonCredits !== 'function') {
        return null;
      }
      if (!POSITIVE_INT_RE.test(rawId)) {
        return null;
      }
      const personId = Number(rawId);
      if (!Number.isSafeInteger(personId) || personId <= 0) {
        return null;
      }

      let data;
      try {
        data = await provider.getPersonCredits(personId);
      } catch (err) {
        if (isHttp404(err)) {
          return null;
        }
        throw err;
      }
      if (data === null) {
        return null;
      }

      const { person, cast, crew } = data;
      const inLibrary: PersonCredit[] = [];
      const requestable: PersonCredit[] = [];
      for (const item of cast) {
        const credit = mapCastCredit(item);
        if (isInLibrary(credit.availability)) {
          inLibrary.push(credit);
        } else {
          requestable.push(credit);
        }
      }
      requestable.sort(compareNewestFirst);

      const directed: PersonCredit[] = [];
      const written: PersonCredit[] = [];
      for (const item of crew) {
        const group = crewGroupOf(item.job);
        if (group === 'director') {
          directed.push(mapCrewCredit(item, 'director'));
        } else if (group === 'writer') {
          written.push(mapCrewCredit(item, 'writer'));
        }
      }
      directed.sort(compareLibraryThenNewest);
      written.sort(compareLibraryThenNewest);

      const rows: PersonRow[] = [];
      if (inLibrary.length > 0) {
        rows.push({ key: 'in-library', title: 'In your library', credits: inLibrary });
      }
      if (requestable.length > 0) {
        rows.push({ key: 'request', title: 'Request', credits: requestable });
      }
      if (directed.length > 0) {
        rows.push({ key: 'directed', title: 'Directed', credits: directed });
      }
      if (written.length > 0) {
        rows.push({ key: 'written', title: 'Written', credits: written });
      }

      const roles = rolesFromDepartment(person.knownForDepartment);
      if (cast.length > 0 && !roles.includes('actor')) roles.push('actor');
      if (directed.length > 0 && !roles.includes('director')) roles.push('director');
      if (written.length > 0 && !roles.includes('writer')) roles.push('writer');

      const bio = person.biography.trim();
      return {
        id: String(person.id),
        name: person.name,
        imageUrl: person.profileUrl,
        bio: bio.length > 0 ? bio : null,
        facts: buildFacts(person),
        roles,
        rows,
        links: [{ label: 'TMDB', url: `https://www.themoviedb.org/person/${person.id}` }],
      };
    },
  };
}
