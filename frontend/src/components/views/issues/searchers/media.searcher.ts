import { FEATURE_IDS } from '@homelobby/shared';
import { fetchMediaDiscover, fetchSeerrMediaDetail } from '../../../../services';
import { buildMediaReport } from '../issuesRegistry';
import { providerIdFor, type IssueTargetSearcher } from '../targetSearch';

const NOT_IN_LIBRARY = 'Not in the library yet';

function fetchWithSignal(signal: AbortSignal): typeof fetch {
  return (input, init) => fetch(input, { ...init, signal });
}

/** Movies & TV through whichever media issue provider is active (Seerr, Ombi, ...). */
export const searcher: IssueTargetSearcher = {
  id: 'media',
  label: 'Movies & TV',
  providerDomain: 'media',
  featureId: FEATURE_IDS.moviesTv,
  order: 10,
  async search(query, ctx) {
    const res = await fetchMediaDiscover({ query }, fetchWithSignal(ctx.signal));
    if (!res.configured) return [];
    const provider = providerIdFor(ctx.providers, { providerDomain: 'media' }, 'seerr');
    return res.results.map((item) => {
      const inLibrary = item.status === 'available' || item.status === 'partially_available';
      return {
        key: `${item.mediaType}:${item.id}`,
        title: item.title,
        subtitle: [item.mediaType === 'tv' ? 'TV' : 'Movie', item.releaseDate?.slice(0, 4)]
          .filter((part): part is string => typeof part === 'string' && part.length > 0)
          .join(' · '),
        imageUrl: item.posterUrl,
        selectable: inLibrary,
        ...(inLibrary ? {} : { unavailableReason: NOT_IN_LIBRARY }),
        async toDescriptor() {
          // Providers that key issues by their own media id need the title's detail for it.
          const detail = await fetchSeerrMediaDetail(item.mediaType, item.id);
          const mediaId = detail.mediaDbId ?? (provider === 'seerr' ? null : item.id);
          if (mediaId === null || mediaId === undefined) return null;
          return buildMediaReport(provider, mediaId, item.title, item.mediaType, detail.seasons);
        },
      };
    });
  },
};
