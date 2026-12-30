import {
  PeopleSearchResponseSchema,
  PersonPageSchema,
  type PeopleSearchResponse,
  type PersonPage,
} from '@homelobby/shared';
import { requestJson } from './http';

/** Searches people across configured backends (actors, directors, authors, narrators, artists). */
export async function searchPeople(
  q: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PeopleSearchResponse> {
  const params = new URLSearchParams({ q: q.trim() });
  const data = await requestJson(
    `/api/people/search?${params.toString()}`,
    { method: 'GET' },
    fetchImpl,
  );
  return PeopleSearchResponseSchema.parse(data);
}

/** Loads a single person's details and credit rows from the given source. */
export async function fetchPerson(
  sourceId: string,
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PersonPage> {
  const url = `/api/people/${encodeURIComponent(sourceId)}/${encodeURIComponent(id)}`;
  const data = await requestJson(url, { method: 'GET' }, fetchImpl);
  return PersonPageSchema.parse(data);
}
