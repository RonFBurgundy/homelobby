import { useCallback, useEffect, useState } from 'react';
import { Eye, Loader2, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import {
  MUSIC_MIX_MAX_COUNT,
  type FavoriteArtist,
  type CreateMusicMixRequest,
  type MusicMix,
  type MusicMixErrorCode,
  type MusicMixResult,
  type MusicMixTrack,
  type UpdateMusicMixRequest,
} from '@homelobby/shared';
import {
  createMusicMix,
  deleteMusicMix,
  fetchMusicMixResult,
  fetchMusicMixes,
  generateMusicMix,
  mixErrorCode,
  previewMusicMix,
  updateMusicMix,
} from '../../../services/mixesApi';
import { fetchFavoriteArtists, fetchTrackseerrScrobbles } from '../../../services/accountApi';
import { ArtistPickerModal, TasteSetupLine, type PickStep } from '../../music';
import { needsListeningHistory } from './mixSetup';
import { ListRow, StatusChip, ToolButton, ToolTray } from '../../ui';
import { MixEditorModal } from './MixEditorModal';
import {
  MixErrorCallout,
  MixPreviewPanel,
  MixResultPanel,
  formatMixMeta,
  mixErrorMessage,
  mixTypeLabel,
} from './MixPanels';

export interface TrackseerrMixesTabProps {
  readonly active: boolean;
  readonly csrfToken: string | null;
  readonly onOpenAccount?: () => void;
}

type MixPanel =
  | { readonly kind: 'preview'; readonly tracks: ReadonlyArray<MusicMixTrack> }
  | { readonly kind: 'result'; readonly result: MusicMixResult | null; readonly generating: boolean };

interface MixErrorState {
  readonly code: MusicMixErrorCode | null;
}

interface EditorState {
  readonly open: boolean;
  readonly mix?: MusicMix;
}

export function TrackseerrMixesTab({
  active,
  csrfToken,
  onOpenAccount,
}: TrackseerrMixesTabProps): JSX.Element {
  const [mixes, setMixes] = useState<MusicMix[]>([]);
  const [maxMixes, setMaxMixes] = useState<number>(MUSIC_MIX_MAX_COUNT);
  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<MixErrorState | null>(null);
  const [panels, setPanels] = useState<Record<string, MixPanel>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editor, setEditor] = useState<EditorState>({ open: false });
  const [saving, setSaving] = useState<boolean>(false);
  const [lbConnected, setLbConnected] = useState<boolean | null>(null);
  const [hasPicks, setHasPicks] = useState<boolean | null>(null);
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);
  const [pickerStep, setPickerStep] = useState<PickStep>('artists');
  const [pickerInitial, setPickerInitial] = useState<readonly FavoriteArtist[]>([]);
  const [pickerMode, setPickerMode] = useState<'onboarding' | 'edit'>('edit');
  const needsHistory = needsListeningHistory(actionError?.code);

  useEffect(() => {
    if (!needsHistory) return undefined;
    let cancelled = false;
    fetchTrackseerrScrobbles()
      .then((res) => {
        if (!cancelled) setLbConnected(res.config?.listenbrainzConnected ?? true);
      })
      .catch((err: unknown) => {
        console.warn('Could not load ListenBrainz status for the mix prompt', err instanceof Error ? err.message : err);
        // Unknown state: leave the ListenBrainz line out rather than guess.
        if (!cancelled) setLbConnected(true);
      });
    fetchFavoriteArtists()
      .then((res) => {
        if (cancelled) return;
        setHasPicks(res.artists.length > 0);
        setPickerInitial(res.artists);
        setPickerMode(res.onboardingDone ? 'edit' : 'onboarding');
      })
      .catch((err: unknown) => {
        console.warn('Could not load favourite artists for the mix prompt', err instanceof Error ? err.message : err);
        if (!cancelled) setHasPicks(true);
      });
    return () => {
      cancelled = true;
    };
  }, [needsHistory]);

  const openPicker = (step: PickStep): void => {
    setPickerStep(step);
    setPickerOpen(true);
  };

  const loadMixes = useCallback(async (): Promise<void> => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetchMusicMixes();
      setMixes(res.mixes);
      setMaxMixes(res.maxMixes);
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Failed to load mixes');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    void loadMixes();
  }, [active, loadMixes]);

  const setPanel = (id: string, panel: MixPanel | null): void => {
    setPanels((prev) => {
      const next = { ...prev };
      if (panel) next[id] = panel;
      else delete next[id];
      return next;
    });
  };

  const run = async (id: string, work: () => Promise<void>): Promise<void> => {
    if (!csrfToken || busyId) return;
    setBusyId(id);
    setActionError(null);
    try {
      await work();
    } catch (err: unknown) {
      setActionError({ code: mixErrorCode(err) });
    } finally {
      setBusyId(null);
    }
  };

  const handlePreview = (mix: MusicMix): Promise<void> =>
    run(mix.id, async () => {
      const res = await previewMusicMix(mix.id, csrfToken ?? '');
      setPanel(mix.id, { kind: 'preview', tracks: res.tracks });
    });

  const handleGenerate = (mix: MusicMix): Promise<void> =>
    run(mix.id, async () => {
      await generateMusicMix(mix.id, csrfToken ?? '');
      const prior = panels[mix.id];
      setPanel(mix.id, {
        kind: 'result',
        result: prior?.kind === 'result' ? prior.result : null,
        generating: true,
      });
      await loadMixes();
    });

  const handleCheckResult = (mix: MusicMix): Promise<void> =>
    run(mix.id, async () => {
      const res = await fetchMusicMixResult(mix.id);
      setPanel(mix.id, {
        kind: 'result',
        result: res.result,
        generating: res.result === null || res.result.generatedAt === null,
      });
      await loadMixes();
    });

  const handleToggleResult = (mix: MusicMix): Promise<void> => {
    if (panels[mix.id]?.kind === 'result') {
      setPanel(mix.id, null);
      return Promise.resolve();
    }
    return handleCheckResult(mix);
  };

  const handleDelete = (mix: MusicMix): Promise<void> =>
    run(mix.id, async () => {
      await deleteMusicMix(mix.id, csrfToken ?? '');
      setConfirmDeleteId(null);
      setPanel(mix.id, null);
      await loadMixes();
    });

  const handleCreate = async (payload: CreateMusicMixRequest): Promise<string | null> => {
    if (!csrfToken) return 'Sign in again to continue.';
    setSaving(true);
    try {
      await createMusicMix(payload, csrfToken);
      setEditor({ open: false });
      await loadMixes();
      return null;
    } catch (err: unknown) {
      return mixErrorMessage(mixErrorCode(err));
    } finally {
      setSaving(false);
    }
  };

  const handleUpdate = async (id: string, payload: UpdateMusicMixRequest): Promise<string | null> => {
    if (!csrfToken) return 'Sign in again to continue.';
    setSaving(true);
    try {
      await updateMusicMix(id, payload, csrfToken);
      setEditor({ open: false });
      await loadMixes();
      return null;
    } catch (err: unknown) {
      return mixErrorMessage(mixErrorCode(err));
    } finally {
      setSaving(false);
    }
  };

  const atLimit = mixes.length >= maxMixes;

  const renderRow = (mix: MusicMix): JSX.Element => {
    const busy = busyId === mix.id;
    const panel = panels[mix.id];
    const confirming = confirmDeleteId === mix.id;
    return (
      <li key={mix.id} className="space-y-2">
        <ListRow
          as="div"
          tag={<StatusChip tone="neutral" label={mixTypeLabel(mix.mixType, mix.seedArtist)} />}
          title={mix.name}
          meta={formatMixMeta(mix)}
          status={!mix.enabled ? <StatusChip tone="off" label="Paused" /> : undefined}
          tools={
            confirming ? (
              <div className="flex items-center gap-1.5 text-xs text-white">
                <span>Delete this mix?</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDelete(mix)}
                  className="tape-deck-btn h-8 px-3 text-micro text-status-error disabled:opacity-50"
                >
                  Yes
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmDeleteId(null)}
                  className="tape-deck-btn h-8 px-3 text-micro text-neutral-300"
                >
                  No
                </button>
              </div>
            ) : (
              <ToolTray>
                <ToolButton
                  variant="accent"
                  icon={busy ? <Loader2 className="animate-spin" /> : <Play />}
                  label="Generate"
                  busy={busy}
                  disabled={!csrfToken || busyId !== null}
                  onClick={() => void handleGenerate(mix)}
                />
                <ToolButton
                  icon={<Eye />}
                  label="Preview"
                  disabled={!csrfToken || busyId !== null}
                  onClick={() => void handlePreview(mix)}
                />
                <ToolButton
                  icon={<Eye />}
                  label="Result"
                  ariaExpanded={panel?.kind === 'result'}
                  disabled={!csrfToken || busyId !== null}
                  onClick={() => void handleToggleResult(mix)}
                />
                <ToolButton
                  icon={<Pencil />}
                  label="Edit"
                  onClick={() => setEditor({ open: true, mix })}
                />
                <ToolButton
                  variant="danger"
                  icon={<Trash2 />}
                  label="Delete"
                  onClick={() => setConfirmDeleteId(mix.id)}
                />
              </ToolTray>
            )
          }
        />
        {panel?.kind === 'preview' && <MixPreviewPanel tracks={panel.tracks} />}
        {panel?.kind === 'result' && (
          <MixResultPanel
            result={panel.result}
            generating={panel.generating}
            checking={busy}
            onCheckResult={() => void handleCheckResult(mix)}
          />
        )}
      </li>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-neutral-200">
            Mixes
          </h2>
          <p className="text-micro text-[var(--text-secondary)]">
            Mixes are playlists TrackSeerr builds from your listening, synced to Plex.
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <button
            type="button"
            onClick={() => setEditor({ open: true })}
            disabled={atLimit || !csrfToken}
            className="tape-deck-btn inline-flex h-8 shrink-0 items-center gap-1.5 px-3 text-micro text-amber disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New Mix</span>
          </button>
          {atLimit && (
            <p className="text-micro text-[var(--text-muted)]">
              Limit of {maxMixes} mixes reached. Delete one to add another.
            </p>
          )}
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="rounded-[4px] border border-status-error/40 bg-status-error/10 px-4 py-2.5 text-xs text-status-error"
        >
          {loadError}
        </div>
      )}
      {actionError && needsHistory ? (
        <div className="space-y-2">
          <TasteSetupLine
            showPicks={hasPicks === false}
            showListenBrainz={lbConnected === false}
            onPickArtists={() => openPicker('artists')}
            onSetupListenBrainz={() => openPicker('listenbrainz')}
          />
          <p className="text-xs font-mono text-neutral-400">
            This mix needs some listening history first.{' '}
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="underline underline-offset-2 hover:text-white"
            >
              Dismiss
            </button>
          </p>
        </div>
      ) : actionError ? (
        <MixErrorCallout code={actionError.code} onOpenAccount={onOpenAccount} />
      ) : null}
      <ArtistPickerModal
        open={pickerOpen}
        csrfToken={csrfToken}
        initial={pickerInitial}
        onClose={() => setPickerOpen(false)}
        onSaved={(res) => {
          setHasPicks(res.artists.length > 0);
          setPickerInitial(res.artists);
        }}
        mode={pickerMode}
        initialStep={pickerStep}
      />

      {loading && mixes.length === 0 ? (
        <div className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 text-center text-xs text-[var(--text-secondary)]">
          Loading mixes...
        </div>
      ) : mixes.length === 0 ? (
        <div className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 text-center text-xs text-[var(--text-secondary)]">
          Mixes are playlists TrackSeerr builds from your listening, synced to Plex.
        </div>
      ) : (
        <ul className="space-y-2">{mixes.map(renderRow)}</ul>
      )}

      <MixEditorModal
        open={editor.open}
        initial={editor.mix}
        submitting={saving}
        onCreate={handleCreate}
        onUpdate={handleUpdate}
        onClose={() => setEditor({ open: false })}
      />
    </div>
  );
}
