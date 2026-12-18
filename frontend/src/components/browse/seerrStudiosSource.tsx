import type { SeerrMediaItem } from '@homelobby/shared';
import { MediaPosterCard } from '../media';
import { fetchSeerrStudioDiscover, fetchSeerrStudios } from '../../services/seerrApi';
import { seerrRef } from '../../detail/refs';
import type { BrowseCollectionSource } from './types';

/** Browse adapter: Seerr movie studios (Marvel, Pixar, ...). */
export const seerrStudiosSource: BrowseCollectionSource<SeerrMediaItem> = {
  id: 'seerr-studios',
  rowTitle: 'Studios',
  async listEntities() {
    const res = await fetchSeerrStudios();
    if (!res.configured) return [];
    return res.studios.map((studio) => ({
      id: String(studio.id),
      name: studio.name,
      logoUrl: studio.logoUrl,
    }));
  },
  async loadPage(entityId, page) {
    const id = Number(entityId);
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error('Unknown studio');
    }
    const res = await fetchSeerrStudioDiscover(id, page);
    return {
      title: res.studio.name,
      logoUrl: res.studio.logoUrl,
      page: res.page,
      totalPages: res.totalPages,
      items: res.results,
    };
  },
  itemKey: (item) => `${item.mediaType}-${item.id}`,
  renderItem: (item, open) => <MediaPosterCard item={item} onOpen={open} />,
  onOpenItem: (item, host) => host.openDetail(seerrRef(item.mediaType, item.id)),
};
