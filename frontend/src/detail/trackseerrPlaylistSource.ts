import type { MusicPlaylistTrack, RecentRequestItem } from '@homelobby/shared';
import {
  summarizeTracks,
  toTrackRequest,
  trackChip,
} from '../components/views/requests/playlistSelection';
import { fetchMusicPlaylistTracks, requestPlaylistTrack } from '../services/trackseerrApi';
import type { RequestDetailSource, RequestMember } from './requestSources';

const PLAYLIST_PREFIX = 'playlist:';

/** TrackSeerr groups carry `playlist:<id>`; returns the id, or null for any other group. */
export function trackseerrPlaylistId(item: RecentRequestItem): string | null {
  if (item.domain !== 'music' || item.group === null || item.group.kind !== 'playlist') {
    return null;
  }
  if (!item.group.id.startsWith(PLAYLIST_PREFIX)) {
    return null;
  }
  const id = item.group.id.slice(PLAYLIST_PREFIX.length);
  return id === '' ? null : id;
}

function toMember(
  playlistId: string,
  track: MusicPlaylistTrack,
  index: number,
): RequestMember {
  const chip = trackChip(track);
  const subtitle = [track.artist, track.album].filter((part) => part !== null && part !== '');
  return {
    key: `pl:${playlistId}:${index}:${track.title}`,
    title: track.title,
    subtitle: subtitle.length > 0 ? subtitle.join(' · ') : null,
    tone: chip.tone,
    label: chip.label,
    requestable: track.requestable,
    request: track.requestable
      ? async (token) => {
          const outcome = await requestPlaylistTrack(toTrackRequest(track), token, playlistId);
          return outcome.status === 'requested'
            ? { status: 'requested' }
            : { status: 'refresh', message: outcome.message };
        }
      : null,
  };
}

/** TrackSeerr playlist requests: members are the playlist's tracks with u2's per-track state. */
export const trackseerrPlaylistSource: RequestDetailSource = {
  id: 'trackseerr-playlist',
  focusLabel: 'Open playlist',
  canHandle: (item) => trackseerrPlaylistId(item) !== null,
  async loadMembers(item) {
    const playlistId = trackseerrPlaylistId(item);
    if (playlistId === null) {
      return { members: [], summary: null };
    }
    const res = await fetchMusicPlaylistTracks(playlistId);
    const summary = summarizeTracks(res.tracks, { total: res.total, missing: res.missing });
    return {
      members: res.tracks.map((track, index) => toMember(playlistId, track, index)),
      summary: `${summary.inLibrary} of ${summary.total} in library · ${summary.missing} missing`,
    };
  },
  focusFor(item) {
    const playlistId = trackseerrPlaylistId(item);
    return playlistId === null
      ? null
      : { domain: 'music', section: 'playlists', itemId: playlistId };
  },
};
