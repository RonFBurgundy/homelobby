import type { CreateMusicRequestResponse, MusicDiscoveryItem } from '@homelobby/shared';
import { runThenNotifyRequested } from '../hooks/useDiscoverEvents';
import { postMusicRequest } from '../services/api';

/**
 * Requests a catalogue item (e.g. an album in an artist window). Every host sends this same request;
 * a failure throws, so the caller never shows a request that did not go through.
 */
export async function requestDiscoveryMusicItem(
  item: MusicDiscoveryItem,
  csrfToken: string | null,
): Promise<CreateMusicRequestResponse> {
  if (!csrfToken) {
    throw new Error('Session token missing. Please reload the page.');
  }
  return runThenNotifyRequested(
    () =>
      postMusicRequest(
        {
          itemType: item.itemType,
          title: item.title,
          artist: item.artist || item.title,
          album: item.album,
          coverUrl: item.coverUrl,
          releaseDate: item.releaseDate,
          foreignId: null,
        },
        csrfToken,
      ),
    item.artist || item.title,
  );
}
