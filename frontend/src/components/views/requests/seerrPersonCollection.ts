import type { SeerrCollection, SeerrMediaItem, SeerrPersonDetail } from '@homelobby/shared';

/**
 * Human life line for a person: "Born 1970-01-01 in London", "1950-01-01 - 2020-01-01",
 * or null when nothing is known.
 */
export function personLifeLine(
  person: Pick<SeerrPersonDetail, 'birthday' | 'deathday' | 'placeOfBirth'>,
): string | null {
  const { birthday, deathday, placeOfBirth } = person;
  if (birthday && deathday) {
    return placeOfBirth
      ? `${birthday} \u2013 ${deathday} \u00b7 born in ${placeOfBirth}`
      : `${birthday} \u2013 ${deathday}`;
  }
  if (birthday) {
    return placeOfBirth ? `Born ${birthday} in ${placeOfBirth}` : `Born ${birthday}`;
  }
  if (placeOfBirth) {
    return `Born in ${placeOfBirth}`;
  }
  return null;
}

/** Collection parts excluding the title currently being viewed. */
export function otherCollectionParts(
  collection: Pick<SeerrCollection, 'parts'>,
  currentId: number,
): SeerrMediaItem[] {
  return collection.parts.filter(
    (part) => !(part.mediaType === 'movie' && part.id === currentId),
  );
}
