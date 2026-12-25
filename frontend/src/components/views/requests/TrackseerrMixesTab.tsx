import { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, Loader2, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import {
  MUSIC_MIX_MAX_COUNT,
  type FavoriteArtist,
  type CreateMusicMixRequest,
  type MusicMix,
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
import { keepInView } from '../../../lib';
import { ArtistPickerModal, TasteSetupLine, type PickStep } from '../../music';
import { needsListeningHistory } from './mixSetup';
import { ConfirmDialog, ListRow, Modal, StatusChip, ToolButton, ToolTray, useToast } from '../../ui';
import { MixEditorModal } from './MixEditorModal';
import {
  MixPreviewPanel,
  MixResultPanel,
  formatMixMeta,
  mixErrorMessage,
  mixTypeLabel,
} from './MixPanels';

export function upsertMix(mixes: readonly MusicMix[], saved: MusicMix): MusicMix[] {
  const exists = mixes.some((m) => m.id === saved.id);
  return exists ? mixes.map((m) => (m.id === saved.id ? saved : m)) : [saved, ...mixes];
}

export function removeMix(mixes: readonly MusicMix[], id: string): MusicMix[] {
  return mixes.filter((m) => m.id !== id);
}

export interface TrackseerrMixesTabProps {
  readonly active: boolean;
  readonly csrfToken: string | null;
  readonly onOpenAccount?: () => void;
}

type MixPanel =
  | { readonly kind: 'preview'; readonly tracks: ReadonlyArray<MusicMixTrack> }
  | { readonly kind: 'result'; readonly result: MusicMixResult | null; readonly generating: boolean };

interface EditorState {
  readonly open: boolean;
  readonly mix?: MusicMix;
}

export function TrackseerrMixesTab({
  active,
  csrfToken,
  onOpenAccount,
}: TrackseerrMixesTabProps): JSX.Element {
  const toast = useToast();
  const [mixes, setMixes] = useState<MusicMix[]>([]);
  const [maxMixes, setMaxMixes] = useState<number>(MUSIC_MIX_MAX_COUNT);
  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [historyPromptOpen, setHistoryPromptOpen] = useState<boolean>(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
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
  const mixesRef = useRef<MusicMix[]>(mixes);
  mixesRef.current = mixes;
  const rowRefs = useRef<Map<string, HTMLLIElement>>(new Map());

  useEffect(() => {
    if (!historyPromptOpen) return undefined;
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
  }, [historyPromptOpen]);

  const openPicker = (step: PickStep): void => {
    setHistoryPromptOpen(false);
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
      const message = err instanceof Error ? err.message : 'Failed to load mixes';
      if (mixesRef.current.length > 0) {
        toast.error(message);
      } else {
        setLoadError(message);
      }
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (!active) return;
    void loadMixes();
  }, [active, loadMixes]);

  const setRowRef = useCallback((id: string, el: HTMLLIElement | null): void => {
    if (el) rowRefs.current.set(id, el);
    else rowRefs.current.delete(id);
  }, []);

  const setPanel = (id: string, panel: MixPanel | null): void => {
    keepInView(rowRefs.current.get(id) ?? null, () => {
      setPanels((prev) => {
        const next = { ...prev };
        if (panel) next[id] = panel;
        else delete next[id];
        return next;
      });
    });
  };

  const run = async (id: string, work: () => Promise<void>): Promise<void> => {
    if (!csrfToken || busyId) return;
    setBusyId(id);
    try {
      await work();
    } catch (err: unknown) {
      const code = mixErrorCode(err);
      if (needsListeningHistory(code)) {
        setHistoryPromptOpen(true);
      } else {
        toast.error(
          mixErrorMessage(code),
          code === 'music_unlinked' && onOpenAccount
            ? { action: { label: 'Open Account', onClick: onOpenAccount } }
            : undefined,
        );
      }
    } finally {
      setBusyId(null);
    }
  };

  const handlePreview = (mix: MusicMix): Promise<void> => {
    if (panels[mix.id]?.kind === 'preview') {
      setPanel(mix.id, null);
      return Promise.resolve();
    }
    return run(mix.id, async () => {
      const res = await previewMusicMix(mix.id, csrfToken ?? '');
      setPanel(mix.id, { kind: 'preview', tracks: res.tracks });
    });
  };

  const handleGenerate = (mix: MusicMix): Promise<void> =>
    run(mix.id, async () => {
      await generateMusicMix(mix.id, csrfToken ?? '');
      const prior = panels[mix.id];
      setPanel(mix.id, {
        kind: 'result',
        result: prior?.kind === 'result' ? prior.result : null,
        generating: true,
      });
      toast.success(`Generating "${mix.name}"…`);
    });

  const handleCheckResult = (mix: MusicMix): Promise<void> =>
    run(mix.id, async () => {
      const res = await fetchMusicMixResult(mix.id);
      setPanel(mix.id, {
        kind: 'result',
        result: res.result,
        generating: res.result === null || res.result.generatedAt === null,
      });
      const generatedAt = res.result?.generatedAt;
      if (generatedAt) {
        setMixes((prev) =>
          prev.map((m) => (m.id === mix.id ? { ...m, lastGeneratedAt: generatedAt } : m)),
        );
      }
    });

  const handleToggleResult = (mix: MusicMix): Promise<void> => {
    if (panels[mix.id]?.kind === 'result') {
      setPanel(mix.id, null);
      return Promise.resolve();
    }
    return handleCheckResult(mix);
  };

  const handleDelete = async (mix: MusicMix): Promise<void> => {
    if (!csrfToken || busyId) return;
    setBusyId(mix.id);
    setDeleteError(null);
    try {
      await deleteMusicMix(mix.id, csrfToken);
      setConfirmDeleteId(null);
      setPanel(mix.id, null);
      setMixes((prev) => removeMix(prev, mix.id));
      toast.success('Mix deleted.');
    } catch (err: unknown) {
      setDeleteError(mixErrorMessage(mixErrorCode(err)));
    } finally {
      setBusyId(null);
    }
  };

  const handleCreate = async (payload: CreateMusicMixRequest): Promise<string | null> => {
    if (!csrfToken) return 'Sign in again to continue.';
    setSaving(true);
    try {
      const created = await createMusicMix(payload, csrfToken);
      setMixes((prev) => upsertMix(prev, created));
      setEditor({ open: false });
      toast.success(`Created mix "${created.name}".`);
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
      const updated = await updateMusicMix(id, payload, csrfToken);
      setMixes((prev) => upsertMix(prev, updated));
      setEditor({ open: false });
      toast.success(`Updated mix "${updated.name}".`);
      return null;
    } catch (err: unknown) {
      return mixErrorMessage(mixErrorCode(err));
    } finally {
      setSaving(false);
    }
  };

  const atLimit = mixes.length >= maxMixes;
  const confirmMix = mixes.find((m) => m.id === confirmDeleteId);

  const renderRow = (mix: MusicMix): JSX.Element => {
    const busy = busyId === mix.id;
    const panel = panels[mix.id];
    return (
      <li key={mix.id} ref={(el) => setRowRef(mix.id, el)} className="space-y-2">
        <ListRow
          as="div"
          tag={<StatusChip tone="neutral" label={mixTypeLabel(mix.mixType, mix.seedArtist)} />}
          title={mix.name}
          meta={formatMixMeta(mix)}
          status={!mix.enabled ? <StatusChip tone="off" label="Paused" /> : undefined}
          tools={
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
                onClick={() => {
                  setDeleteError(null);
                  setConfirmDeleteId(mix.id);
                }}
              />
            </ToolTray>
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
          <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-ink/90">
            Mixes
          </h2>
          <p className="text-micro text-ink-secondary">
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
            <span>New mix</span>
          </button>
          {atLimit && (
            <p className="text-micro text-ink-muted">
              Limit of {maxMixes} mixes reached. Delete one to add another.
            </p>
          )}
        </div>
      </div>

      {loadError && mixes.length === 0 && (
        <div
          role="alert"
          className="rounded-card border border-status-error/40 bg-status-error/10 px-4 py-2.5 text-xs text-status-error"
        >
          {loadError}
        </div>
      )}

      <Modal
        open={historyPromptOpen}
        onClose={() => setHistoryPromptOpen(false)}
        title="Listening history needed"
        size="sm"
      >
        <div className="space-y-3">
          <p className="text-xs text-ink-secondary">
            This mix needs some listening history (or favourite artists) first.
          </p>
          <TasteSetupLine
            showPicks={hasPicks === false}
            showListenBrainz={lbConnected === false}
            onPickArtists={() => openPicker('artists')}
            onSetupListenBrainz={() => openPicker('listenbrainz')}
          />
          {onOpenAccount && (
            <button
              type="button"
              onClick={() => {
                setHistoryPromptOpen(false);
                onOpenAccount();
              }}
              className="tape-deck-btn h-8 px-3 text-micro text-amber"
            >
              Set up favourite artists
            </button>
          )}
        </div>
      </Modal>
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
        <div
          aria-busy="true"
          aria-label="Loading mixes"
          className="min-h-[12rem] space-y-2"
        >
          <div className="h-20 animate-pulse rounded-card border border-line-subtle bg-card" />
          <div className="h-20 animate-pulse rounded-card border border-line-subtle bg-card" />
        </div>
      ) : mixes.length === 0 ? (
        <div className="rounded-card border border-line-subtle bg-card p-6 text-center text-xs text-ink-secondary">
          Mixes are playlists TrackSeerr builds from your listening, synced to Plex.
        </div>
      ) : (
        <ul className="space-y-2">{mixes.map(renderRow)}</ul>
      )}

      <ConfirmDialog
        open={confirmMix !== undefined}
        title="Delete mix"
        message={`Delete ${confirmMix?.name ?? 'this mix'}? This cannot be undone.`}
        busy={busyId !== null}
        error={deleteError}
        onConfirm={() => {
          if (confirmMix) void handleDelete(confirmMix);
        }}
        onCancel={() => {
          setConfirmDeleteId(null);
          setDeleteError(null);
        }}
      />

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
