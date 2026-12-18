import type { SeerrMediaItem } from '@homelobby/shared';
import { MediaPosterCard } from '../media';
import { fetchSeerrNetworkDiscover, fetchSeerrNetworks } from '../../services/seerrApi';
import { seerrRef } from '../../detail/refs';
import type { BrowseCollectionSource } from './types';

/** First browse adapter: Seerr TV networks (HBO, Netflix, ...). */
export const seerrNetworksSource: BrowseCollectionSource<SeerrMediaItem> = {
  id: 'seerr-networks',
  rowTitle: 'Networks',
  async listEntities() {
    const res = await fetchSeerrNetworks();
    if (!res.configured) return [];
    return res.networks.map((network) => ({
      id: String(network.id),
      name: network.name,
      logoUrl: network.logoUrl,
    }));
  },
  async loadPage(entityId, page) {
    const id = Number(entityId);
    if (!Number.isInteger(id) || id <= 0) {
      throw new Error('Unknown network');
    }
    const res = await fetchSeerrNetworkDiscover(id, page);
    return {
      title: res.network.name,
      logoUrl: res.network.logoUrl,
      page: res.page,
      totalPages: res.totalPages,
      items: res.results,
    };
  },
  itemKey: (item) => `${item.mediaType}-${item.id}`,
  renderItem: (item, open) => <MediaPosterCard item={item} onOpen={open} />,
  onOpenItem: (item, host) => host.openDetail(seerrRef(item.mediaType, item.id)),
};
