import { useEffect, useId, type ReactNode } from 'react';
import { Disc3, Loader2, Mic2, X } from 'lucide-react';
import type { MusicLibraryAlbum, MusicLibraryArtist, MusicLibraryTrack } from '@homelobby/shared';
import { useHistoryLayer } from '../../../hooks/useHistoryLayer';
import { ArtCard, ListRow, StatusChip } from '../../ui';
import { albumFacts, formatTrackDuration, trackNumberLabel } from './musicLibraryFormat';

export interface MusicLibraryAlbumCardProps {
  readonly album: MusicLibraryAlbum;
  readonly onOpen: (album: MusicLibraryAlbum) => void;
}

export function MusicLibraryAlbumCard({ album, onOpen }: MusicLibraryAlbumCardProps): JSX.Element {
  return (
    <ArtCard
      aspect="square"
      imageUrl={album.coverUrl}
      imageAlt={`Cover for ${album.title}`}
      placeholderIcon={<Disc3 className="h-9 w-9 text-amber/50" aria-hidden="true" />}
      title={album.title}
      subtitle={album.artist ?? 'Unknown artist'}
      tag={<StatusChip tone="neutral" label="ALBUM" />}
      meta={<p className="font-mono text-amber">{albumFacts(album).slice(0, 2).join(' · ')}</p>}
      onOpen={() => onOpen(album)}
      openLabel={`View album ${album.title}`}
    />
  );
}

export interface MusicLibraryArtistCardProps {
  readonly artist: MusicLibraryArtist;
  readonly onOpen: (artist: MusicLibraryArtist) => void;
}

export function MusicLibraryArtistCard({ artist, onOpen }: MusicLibraryArtistCardProps): JSX.Element {
  return (
    <ArtCard
      aspect="square"
      imageUrl={artist.coverUrl}
      imageAlt={`Photo of ${artist.name}`}
      placeholderIcon={<Mic2 className="h-9 w-9 text-amber/50" aria-hidden="true" />}
      title={artist.name}
      subtitle={`${artist.albumCount} ${artist.albumCount === 1 ? 'album' : 'albums'}`}
      tag={<StatusChip tone="neutral" label="ARTIST" />}
      onOpen={() => onOpen(artist)}
      openLabel={`View artist ${artist.name}`}
    />
  );
}

export interface MusicLibraryGridProps<T> {
  readonly items: readonly T[];
  readonly gridClass: string;
  readonly keyOf: (item: T) => string;
  readonly render: (item: T) => ReactNode;
}

export function MusicLibraryGrid<T>({ items, gridClass, keyOf, render }: MusicLibraryGridProps<T>): JSX.Element {
  return (
    <div className={gridClass}>
      {items.map((item) => (
        <div key={keyOf(item)} className="min-w-0">
          {render(item)}
        </div>
      ))}
    </div>
  );
}

export interface MusicLibraryModalProps {
  readonly title: string;
  readonly closeLabel: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

/** Shared dialog shell for album and artist details; Escape, backdrop click and Back all close it. */
export function MusicLibraryModal({ title, closeLabel, onClose, children }: MusicLibraryModalProps): JSX.Element {
  useHistoryLayer(true, onClose);
  const titleId = useId();

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-0 sm:p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="m-0 flex h-full w-full max-w-none flex-col rounded-none border border-line bg-surface sm:m-auto sm:h-auto sm:max-h-[90dvh] sm:max-w-2xl sm:rounded-[4px]">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-3.5">
          <h3 id={titleId} className="truncate text-sm font-semibold uppercase tracking-wider text-[var(--text-primary)]">
            {title}
          </h3>
          <button type="button" onClick={onClose} aria-label={closeLabel} className="tape-deck-btn h-8 shrink-0 px-2 text-xs">
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
        <div className="modal-body-scroll min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

function ErrorNote({ message }: { readonly message: string }): JSX.Element {
  return (
    <div role="alert" className="mb-3 rounded-[3px] border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber">
      {message}
    </div>
  );
}

function LoadingNote({ label }: { readonly label: string }): JSX.Element {
  return (
    <p className="mt-3 flex items-center gap-2 text-xs text-[var(--text-muted)]" role="status">
      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      {label}
    </p>
  );
}

function CoverBox({ url, alt, fallback }: { readonly url: string | null; readonly alt: string; readonly fallback: ReactNode }): JSX.Element {
  return (
    <div className="mx-auto aspect-square w-32 shrink-0 overflow-hidden rounded-[4px] border border-line bg-[var(--bg-card)] sm:mx-0">
      {url ? (
        <img src={url} alt={alt} loading="lazy" decoding="async" className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-amber/60">{fallback}</div>
      )}
    </div>
  );
}

export interface MusicLibraryTrackListProps {
  readonly tracks: readonly MusicLibraryTrack[];
}

/** Track rows are text only: this app lists the library, it does not stream it. */
export function MusicLibraryTrackList({ tracks }: MusicLibraryTrackListProps): JSX.Element {
  const multiDisc = new Set(tracks.map((t) => t.discNumber)).size > 1;
  return (
    <ul className="space-y-2" aria-label="Tracks">
      {tracks.map((track) => {
        const number = trackNumberLabel(track, multiDisc);
        const length = formatTrackDuration(track.durationSeconds);
        return (
          <ListRow
            key={track.id}
            title={track.title}
            subtitle={track.artist ?? undefined}
            tag={number ? <StatusChip tone="neutral" label={number} /> : undefined}
            meta={length ? <span className="font-mono text-micro text-[var(--text-muted)]">{length}</span> : undefined}
          />
        );
      })}
    </ul>
  );
}

export interface MusicLibraryAlbumModalProps {
  readonly album: MusicLibraryAlbum;
  readonly tracks: readonly MusicLibraryTrack[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly onClose: () => void;
}

export function MusicLibraryAlbumModal({ album, tracks, loading, error, onClose }: MusicLibraryAlbumModalProps): JSX.Element {
  return (
    <MusicLibraryModal title={album.title} closeLabel="Close album details" onClose={onClose}>
      <div className="flex flex-col gap-4 sm:flex-row">
        <CoverBox url={album.coverUrl} alt={`Cover for ${album.title}`} fallback={<Disc3 className="h-10 w-10" aria-hidden="true" />} />
        <div className="min-w-0 flex-1 space-y-2">
          {album.artist ? <p className="text-xs text-amber">{album.artist}</p> : null}
          {album.genres.length > 0 ? <p className="text-xs text-[var(--text-muted)]">{album.genres.join(', ')}</p> : null}
          <p className="font-mono text-micro uppercase tracking-wider text-[var(--text-muted)]">{albumFacts(album).join(' · ')}</p>
          <p className="text-xs text-[var(--text-secondary)]">Open this album in your music app to listen.</p>
        </div>
      </div>
      <div className="mt-5">
        {error ? <ErrorNote message={error} /> : null}
        {tracks.length > 0 ? <MusicLibraryTrackList tracks={tracks} /> : null}
        {!loading && !error && tracks.length === 0 ? <p className="text-xs text-[var(--text-muted)]">No tracks listed.</p> : null}
        {loading ? <LoadingNote label="Loading tracks..." /> : null}
      </div>
    </MusicLibraryModal>
  );
}

export interface MusicLibraryArtistModalProps {
  readonly artist: MusicLibraryArtist;
  readonly albums: readonly MusicLibraryAlbum[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly onOpenAlbum: (album: MusicLibraryAlbum) => void;
  readonly onClose: () => void;
}

export function MusicLibraryArtistModal({
  artist,
  albums,
  loading,
  error,
  onOpenAlbum,
  onClose,
}: MusicLibraryArtistModalProps): JSX.Element {
  return (
    <MusicLibraryModal title={artist.name} closeLabel="Close artist details" onClose={onClose}>
      <div className="flex flex-col gap-4 sm:flex-row">
        <CoverBox url={artist.coverUrl} alt={`Photo of ${artist.name}`} fallback={<Mic2 className="h-10 w-10" aria-hidden="true" />} />
        <div className="min-w-0 flex-1 space-y-2">
          <p className="font-mono text-micro uppercase tracking-wider text-[var(--text-muted)]">
            {artist.albumCount} {artist.albumCount === 1 ? 'album' : 'albums'}
          </p>
        </div>
      </div>
      <div className="mt-5">
        {error ? <ErrorNote message={error} /> : null}
        {albums.length > 0 ? (
          <ul className="space-y-2" aria-label="Albums">
            {albums.map((album) => (
              <ListRow
                key={album.id}
                title={album.title}
                subtitle={albumFacts(album).join(' · ')}
                tools={
                  <button
                    type="button"
                    onClick={() => onOpenAlbum(album)}
                    aria-label={`View album ${album.title}`}
                    className="tape-deck-btn inline-flex h-8 items-center px-3 text-xs text-amber"
                  >
                    Tracks
                  </button>
                }
              />
            ))}
          </ul>
        ) : null}
        {!loading && !error && albums.length === 0 ? <p className="text-xs text-[var(--text-muted)]">No albums listed.</p> : null}
        {loading ? <LoadingNote label="Loading albums..." /> : null}
      </div>
    </MusicLibraryModal>
  );
}
