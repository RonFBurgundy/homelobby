import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { SeerrCollection, SeerrMediaItem, SeerrPersonDetail } from '@homelobby/shared';
import { fetchSeerrCollection, fetchSeerrPerson } from '../../services';
import {
  SeerrCollectionRail,
  SeerrPersonBody,
  otherCollectionParts,
  personLifeLine,
} from '../views/requests';

function item(id: number, title: string, mediaType: 'movie' | 'tv' = 'movie'): SeerrMediaItem {
  return {
    id,
    mediaType,
    title,
    overview: '',
    releaseDate: '2001-01-01',
    posterUrl: null,
    backdropUrl: null,
    voteAverage: 7.1,
    status: 'unknown',
  };
}

const person: SeerrPersonDetail = {
  id: 7,
  name: 'Jane Actor',
  biography: 'Born to act.',
  birthday: '1970-01-01',
  deathday: null,
  placeOfBirth: 'London',
  knownForDepartment: 'Acting',
  profileUrl: null,
  credits: [item(1, 'First Film'), item(2, 'Second Show', 'tv')],
};

const collection: SeerrCollection = {
  id: 10,
  name: 'Saga Collection',
  overview: '',
  posterUrl: null,
  backdropUrl: null,
  parts: [item(1, 'Part One'), item(2, 'Part Two')],
};

describe('person and collection helpers', () => {
  it('formats the life line', () => {
    expect(personLifeLine({ birthday: '1970-01-01', deathday: null, placeOfBirth: 'London' })).toBe(
      'Born 1970-01-01 in London',
    );
    expect(personLifeLine({ birthday: '1970-01-01', deathday: null, placeOfBirth: null })).toBe(
      'Born 1970-01-01',
    );
    expect(
      personLifeLine({ birthday: '1950-01-01', deathday: '2020-01-01', placeOfBirth: null }),
    ).toBe('1950-01-01 \u2013 2020-01-01');
    expect(personLifeLine({ birthday: null, deathday: null, placeOfBirth: null })).toBeNull();
  });

  it('hides the current title from collection parts', () => {
    expect(otherCollectionParts(collection, 1).map((p) => p.title)).toEqual(['Part Two']);
    expect(otherCollectionParts(collection, 99)).toHaveLength(2);
  });
});

describe('person and collection views', () => {
  it('renders the person body with Back, bio, and Known for cards', () => {
    const html = renderToStaticMarkup(
      <SeerrPersonBody person={person} onBack={vi.fn()} onSelectTitle={vi.fn()} />,
    );
    expect(html).toContain('Jane Actor');
    expect(html).toContain('Back');
    expect(html).toContain('Born 1970-01-01 in London');
    expect(html).toContain('Read more');
    expect(html).toContain('Known for');
    expect(html).toContain('First Film');
    expect(html).toContain('Second Show');
  });

  it('renders the collection rail without the current title', () => {
    const html = renderToStaticMarkup(
      <SeerrCollectionRail collection={collection} currentId={1} onSelectTitle={vi.fn()} />,
    );
    expect(html).toContain('Part of Saga Collection');
    expect(html).toContain('Part Two');
    expect(html).not.toContain('Part One');

    const both = renderToStaticMarkup(
      <SeerrCollectionRail collection={collection} currentId={99} onSelectTitle={vi.fn()} />,
    );
    expect(both).toContain('Part One');
    expect(both).toContain('Part Two');
  });
});

describe('seerr person/collection api helpers', () => {
  it('requests the person and collection endpoints and parses the payload', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      const body = url.includes('/person/') ? person : collection;
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    const p = await fetchSeerrPerson(7, fetchImpl);
    const c = await fetchSeerrCollection(10, fetchImpl);
    expect(p.name).toBe('Jane Actor');
    expect(c.parts).toHaveLength(2);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/requests/media/person/7');
    expect(fetchImpl.mock.calls[1]?.[0]).toBe('/api/requests/media/collection/10');
  });
});
