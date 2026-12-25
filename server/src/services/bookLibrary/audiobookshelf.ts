import type { AudiobookshelfClient } from '../../providers/index.js';
import type { AudiobookLibrarySource } from './types.js';

export const AUDIOBOOKSHELF_AUDIOBOOK_SOURCE_ID = 'audiobookshelf';

/** Pure delegation: the Audiobookshelf client already speaks the source contract. */
export function createAudiobookshelfAudiobookSource(
  client: AudiobookshelfClient,
): AudiobookLibrarySource {
  const { listCollections } = client;
  return {
    sourceId: AUDIOBOOKSHELF_AUDIOBOOK_SOURCE_ID,
    label: 'Audiobookshelf',
    isAvailable: () => client.isConfigured(),
    listAudiobooks: (params) => client.listAudiobooks(params),
    ...(listCollections ? { listCollections: () => listCollections.call(client) } : {}),
    fetchCover: (itemId) => client.fetchCover(itemId),
    fetchDownloadStream: (itemId, options) => client.fetchDownloadStream(itemId, options),
  };
}
