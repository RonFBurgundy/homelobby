import { ListRow } from '../../ui';
import { usePlexPlaylists } from '../../../hooks';
import type { PlexPlaylistItem, PlexPlaylistSummary } from '@homelobby/shared';
import { describePlexPlaylistMeta, formatTrackLength } from './plexPlaylists';

export interface PlexPlaylistsGroupViewProps {
  readonly playlists: readonly PlexPlaylistSummary[];
  readonly selectedKey: string | null;
  readonly items: readonly PlexPlaylistItem[];
  readonly itemsLoading: boolean;
  readonly error: string | null;
  readonly onSelect: (ratingKey: string) => void;
}

export function PlexPlaylistsGroupView({
  playlists,
  selectedKey,
  items,
  itemsLoading,
  error,
  onSelect,
}: PlexPlaylistsGroupViewProps): JSX.Element | null {
  if (playlists.length === 0) {
    return null;
  }
  return (
    <section aria-label="Your Plex playlists" className="space-y-3">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
        From your Plex ({playlists.length})
      </h2>
      {error && (
        <p role="status" className="text-xs text-status-error">
          {error}
        </p>
      )}
      <ul className="grid grid-cols-1 gap-2 xl:grid-cols-2">
        {playlists.map((pl) => {
          const isSelected = selectedKey === pl.ratingKey;
          return (
            <ListRow
              key={pl.ratingKey}
              title={pl.title.length > 0 ? pl.title : 'Untitled playlist'}
              meta={describePlexPlaylistMeta(pl.trackCount, pl.durationMs)}
              tools={
                <button
                  type="button"
                  aria-expanded={isSelected}
                  onClick={() => onSelect(pl.ratingKey)}
                  className="tape-deck-btn h-7 px-2 text-micro"
                >
                  {isSelected ? 'Hide tracks' : 'Show tracks'}
                </button>
              }
            >
              {isSelected && (
                <div className="mt-2 border-t border-[var(--border-subtle)] pt-2">
                  {itemsLoading ? (
                    <p className="text-center text-micro text-[var(--text-secondary)]">
                      Loading tracks...
                    </p>
                  ) : items.length === 0 ? (
                    <p className="text-center text-micro text-[var(--text-muted)]">
                      No tracks in this playlist.
                    </p>
                  ) : (
                    <ol className="space-y-1">
                      {items.map((item) => (
                        <li
                          key={item.id}
                          className="flex items-baseline justify-between gap-2 text-xs"
                        >
                          <span className="min-w-0 truncate text-[var(--text-primary)]">
                            {item.title}
                            <span className="text-[var(--text-secondary)]">
                              {item.artist.length > 0 ? ` - ${item.artist}` : ''}
                              {item.album.length > 0 ? ` - ${item.album}` : ''}
                            </span>
                          </span>
                          <span className="shrink-0 text-micro text-[var(--text-muted)]">
                            {formatTrackLength(item.durationMs)}
                          </span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              )}
            </ListRow>
          );
        })}
      </ul>
    </section>
  );
}

export function PlexPlaylistsGroup({ active }: { readonly active: boolean }): JSX.Element | null {
  const state = usePlexPlaylists(active);
  return (
    <PlexPlaylistsGroupView
      playlists={state.playlists}
      selectedKey={state.selectedKey}
      items={state.items}
      itemsLoading={state.itemsLoading}
      error={state.error}
      onSelect={state.select}
    />
  );
}
