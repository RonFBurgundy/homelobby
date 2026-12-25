import { useEffect, useId, useState, type FormEvent } from 'react';
import { ListMusic, Plus } from 'lucide-react';
import type { CreateMusicPlaylistRequest } from '@homelobby/shared';
import { Modal } from '../../ui';

export interface AddPlaylistModalProps {
  readonly open: boolean;
  readonly submitting: boolean;
  readonly onSubmit: (payload: CreateMusicPlaylistRequest) => Promise<boolean>;
  readonly onClose: () => void;
}

export function AddPlaylistModal({
  open,
  submitting,
  onSubmit,
  onClose,
}: AddPlaylistModalProps): JSX.Element | null {
  const formId = useId();
  const urlInputId = useId();
  const serviceSelectId = useId();
  const [urlOrId, setUrlOrId] = useState<string>('');
  const [service, setService] = useState<'' | 'spotify' | 'deezer' | 'youtube_music'>('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
  }, [open]);

  if (!open) {
    return null;
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const trimmed = urlOrId.trim();
    if (!trimmed) {
      setError('Please enter a playlist URL or ID.');
      return;
    }
    setError(null);
    const payload: CreateMusicPlaylistRequest = service
      ? { urlOrId: trimmed, service }
      : { urlOrId: trimmed };
    const ok = await onSubmit(payload);
    if (ok) {
      setUrlOrId('');
      setService('');
      onClose();
    } else {
      setError('Unable to add playlist. Check the URL/ID and try again.');
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Add synced playlist"
      titleIcon={<ListMusic className="h-4 w-4 shrink-0 text-amber" aria-hidden="true" />}
      closeLabel="Close add playlist modal"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="tape-deck-btn h-8 px-3 text-micro text-ink/85"
          >
            Cancel
          </button>
          <button
            type="submit"
            form={formId}
            disabled={submitting}
            className="tape-deck-btn inline-flex h-8 items-center gap-1.5 px-3 text-micro text-amber disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{submitting ? 'Adding…' : 'Add playlist'}</span>
          </button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          void handleSubmit(e);
        }}
      >
          <div className="space-y-4">
            <div>
              <label
                htmlFor={urlInputId}
                className="mb-1.5 block font-mono text-micro font-semibold uppercase tracking-wider text-ink-secondary"
              >
                Playlist URL or ID
              </label>
              <input
                id={urlInputId}
                name="playlistUrlOrId"
                type="text"
                value={urlOrId}
                onChange={(e) => setUrlOrId(e.target.value)}
                placeholder="https://open.spotify.com/playlist/…"
                autoFocus
                className="h-9 w-full rounded-ctl border border-line bg-obsidian px-3 text-xs text-ink placeholder:text-ink-muted focus:border-amber focus:outline-none"
              />
              <p className="mt-1.5 text-micro text-ink-muted">
                Paste a Spotify, Deezer, or YouTube Music playlist URL or raw playlist ID.
              </p>
            </div>

            <div>
              <label
                htmlFor={serviceSelectId}
                className="mb-1.5 block font-mono text-micro font-semibold uppercase tracking-wider text-ink-secondary"
              >
                Music service
              </label>
              <select
                id={serviceSelectId}
                name="playlistService"
                value={service}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === 'spotify' || val === 'deezer' || val === 'youtube_music') {
                    setService(val);
                  } else {
                    setService('');
                  }
                }}
                className="h-9 w-full rounded-ctl border border-line bg-obsidian px-2.5 text-xs text-ink focus:border-amber focus:outline-none"
              >
                <option value="">Auto-detect</option>
                <option value="spotify">Spotify</option>
                <option value="deezer">Deezer</option>
                <option value="youtube_music">YouTube Music</option>
              </select>
            </div>

            {error && (
              <p
                role="alert"
                className="rounded-ctl border border-status-error/40 bg-status-error/10 px-3 py-2 text-xs text-status-error"
              >
                {error}
              </p>
            )}
          </div>
      </form>
    </Modal>
  );
}
