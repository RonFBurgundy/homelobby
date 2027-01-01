import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Trash2, Upload } from 'lucide-react';
import { ConfirmButton, Field, useToast } from '../components/ui';
import {
  fetchBranding,
  resetBrandingAsset,
  setLogoScale,
  uploadBrandingAsset,
  type BrandingKind,
} from '../services/brandingApi';

const CONTROL_CLASS =
  'h-11 w-full rounded-ctl border border-line bg-elevated px-3 py-2 text-xs text-ink file:mr-3 file:rounded-ctl file:border file:border-line file:bg-surface file:px-2.5 file:py-1 file:text-micro file:font-semibold file:uppercase file:tracking-wider file:text-ink-secondary focus:border-amber focus:outline-none disabled:cursor-not-allowed disabled:opacity-50';

const ACCEPTED_IMAGE_TYPES = 'image/svg+xml,image/png,image/jpeg,image/webp,image/gif';

interface BrandingCardConfig {
  readonly kind: BrandingKind;
  readonly title: string;
  readonly inputId: string;
  readonly inputLabel: string;
  readonly previewAlt: string;
  readonly previewFrameClass: string;
  readonly previewImageClass: string;
}

const BRANDING_CARDS: readonly BrandingCardConfig[] = [
  {
    kind: 'logo',
    title: 'Logo',
    inputId: 'branding-logo-file',
    inputLabel: 'Logo image file',
    previewAlt: 'Custom app logo preview',
    previewFrameClass:
      'flex h-24 w-full items-center justify-center overflow-hidden rounded-card border border-line bg-elevated p-3',
    previewImageClass: 'max-h-16 max-w-full object-contain',
  },
  {
    kind: 'login-art',
    title: 'Login art',
    inputId: 'branding-login-art-file',
    inputLabel: 'Login background image file',
    previewAlt: 'Custom login background art preview',
    previewFrameClass:
      'flex h-24 w-full items-center justify-center overflow-hidden rounded-card border border-line bg-elevated',
    previewImageClass: 'h-full w-full object-cover',
  },
];

export interface BrandingFormProps {
  readonly logoUrl: string | null;
  readonly loginArtUrl: string | null;
  readonly logoScale: number;
  readonly selectedFiles: Readonly<Record<BrandingKind, File | null>>;
  readonly busy: BrandingKind | null;
  readonly canEdit: boolean;
  readonly inputKeys: Readonly<Record<BrandingKind, number>>;
  readonly onFileChange: (kind: BrandingKind, file: File | null) => void;
  readonly onUpload: (kind: BrandingKind) => void;
  readonly onRemove: (kind: BrandingKind) => void | Promise<void>;
  readonly onLogoScaleChange: (scale: number) => void;
}

/** Pure presentation of the Logo and Login art upload cards; no fetching. */
export function BrandingForm({
  logoUrl,
  loginArtUrl,
  logoScale,
  selectedFiles,
  busy,
  canEdit,
  inputKeys,
  onFileChange,
  onUpload,
  onRemove,
  onLogoScaleChange,
}: BrandingFormProps): JSX.Element {
  const urls: Readonly<Record<BrandingKind, string | null>> = {
    logo: logoUrl,
    'login-art': loginArtUrl,
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {BRANDING_CARDS.map((card) => {
          const url = urls[card.kind];
          const file = selectedFiles[card.kind];
          const isBusy = busy !== null;
          const isUploading = busy === card.kind;
          const headingId = `branding-card-${card.kind}`;

          return (
            <section
              key={card.kind}
              aria-labelledby={headingId}
              className="space-y-4 rounded-card border border-line-subtle bg-card p-3"
            >
              <h3 id={headingId} className="text-sm font-semibold uppercase tracking-wider text-ink">
                {card.title}
              </h3>

              <div className={card.previewFrameClass}>
                {url ? (
                  <img
                    src={url}
                    alt={card.previewAlt}
                    className={card.previewImageClass}
                    style={card.kind === 'logo' ? { transform: `scale(${logoScale})` } : undefined}
                  />
                ) : (
                  <span className="text-micro uppercase tracking-wider text-ink-muted">
                    Default
                  </span>
                )}
              </div>

              {card.kind === 'logo' ? (
                <div className="flex items-center gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-ctl border border-line-subtle bg-surface">
                    {url ? (
                      <img
                        src={url}
                        alt="Logo button preview"
                        className="h-7 w-7 object-contain"
                        style={{ transform: `scale(${logoScale})` }}
                      />
                    ) : (
                      <img
                        src="/logo-mark.svg"
                        alt=""
                        aria-hidden="true"
                        className="h-7 w-7 object-contain"
                        style={{ transform: `scale(${logoScale})` }}
                      />
                    )}
                  </div>
                  <input
                    id="branding-logo-scale"
                    name="branding-logo-scale"
                    type="range"
                    min="0.5"
                    max="2.5"
                    step="0.05"
                    value={logoScale}
                    disabled={isBusy || !canEdit}
                    aria-label="Logo scale"
                    onChange={(event) => onLogoScaleChange(Number(event.target.value))}
                    className="h-2 w-full accent-amber"
                  />
                  <span className="shrink-0 font-mono text-xs text-ink-secondary">
                    {logoScale.toFixed(2)}×
                  </span>
                </div>
              ) : null}

              <div className="space-y-1">
                <Field label={card.inputLabel} htmlFor={card.inputId}>
                  <input
                    key={`${card.kind}-${inputKeys[card.kind]}`}
                    id={card.inputId}
                    name={card.inputId}
                    type="file"
                    accept={ACCEPTED_IMAGE_TYPES}
                    disabled={isBusy || !canEdit}
                    onChange={(event) => onFileChange(card.kind, event.target.files?.[0] ?? null)}
                    className={CONTROL_CLASS}
                  />
                </Field>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => onUpload(card.kind)}
                  disabled={isBusy || file === null || !canEdit}
                  className="tape-deck-btn inline-flex h-11 items-center justify-center gap-1.5 px-4 text-micro text-ink-secondary disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{isUploading ? 'Uploading…' : 'Upload'}</span>
                </button>
                <ConfirmButton
                  size="md"
                  variant="danger"
                  onConfirm={() => onRemove(card.kind)}
                  disabled={isBusy || url === null || !canEdit}
                  className="tape-deck-btn inline-flex h-11 items-center justify-center gap-1.5 px-4 text-micro text-ink-secondary disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Remove</span>
                </ConfirmButton>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export interface BrandingSectionProps {
  readonly csrfToken: string | null;
  /** Tell the app to reload public health info so the header logo and login art update at once. */
  readonly onAppInfoChanged: () => void;
}

/** Admin editor for uploading or resetting the custom logo and login background art. */
export function BrandingSection({
  csrfToken,
  onAppInfoChanged,
}: BrandingSectionProps): JSX.Element {
  const toast = useToast();
  const [loaded, setLoaded] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [loginArtUrl, setLoginArtUrl] = useState<string | null>(null);
  const [logoScale, setLogoScaleState] = useState<number>(1);
  const [selectedFiles, setSelectedFiles] = useState<Record<BrandingKind, File | null>>({
    logo: null,
    'login-art': null,
  });
  const [inputKeys, setInputKeys] = useState<Record<BrandingKind, number>>({
    logo: 0,
    'login-art': 0,
  });
  const [busy, setBusy] = useState<BrandingKind | null>(null);
  const mountedRef = useRef<boolean>(true);
  const inFlightRef = useRef<boolean>(false);
  const scaleInFlightRef = useRef<boolean>(false);
  const pendingScaleRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback((): void => {
    setLoadError(null);
    fetchBranding()
      .then((next) => {
        if (!mountedRef.current) return;
        setLogoUrl(next.logoUrl);
        setLoginArtUrl(next.loginArtUrl);
        setLogoScaleState(next.logoScale);
        setLoaded(true);
      })
      .catch((err: unknown) => {
        console.error('Unable to load branding assets', err);
        if (mountedRef.current) {
          setLoadError(err instanceof Error ? err.message : 'Unable to load branding assets.');
        }
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleFileChange = useCallback((kind: BrandingKind, file: File | null): void => {
    setSelectedFiles((prev) => ({ ...prev, [kind]: file }));
  }, []);

  const handleUpload = useCallback(
    (kind: BrandingKind): void => {
      const file = selectedFiles[kind];
      if (!csrfToken || !file || inFlightRef.current) return;
      inFlightRef.current = true;
      setBusy(kind);

      void uploadBrandingAsset(kind, file, csrfToken)
        .then((next) => {
          if (!mountedRef.current) return;
          if (kind === 'logo') {
            setLogoUrl(next.logoUrl);
          } else {
            setLoginArtUrl(next.loginArtUrl);
          }
          setLogoScaleState(next.logoScale);
          setSelectedFiles((prev) => ({ ...prev, [kind]: null }));
          setInputKeys((prev) => ({ ...prev, [kind]: prev[kind] + 1 }));
          toast.success(kind === 'logo' ? 'Logo uploaded' : 'Login art uploaded');
          onAppInfoChanged();
        })
        .catch((err: unknown) => {
          console.error('Unable to upload branding asset', err);
          if (!mountedRef.current) return;
          toast.error(err instanceof Error ? err.message : 'Unable to upload branding asset.');
        })
        .finally(() => {
          inFlightRef.current = false;
          if (mountedRef.current) {
            setBusy(null);
          }
        });
    },
    [csrfToken, selectedFiles, onAppInfoChanged, toast],
  );

  const handleRemove = useCallback(
    (kind: BrandingKind): Promise<void> => {
      if (!csrfToken || inFlightRef.current) return Promise.resolve();
      inFlightRef.current = true;
      setBusy(kind);

      return resetBrandingAsset(kind, csrfToken)
        .then((next) => {
          if (!mountedRef.current) return;
          if (kind === 'logo') {
            setLogoUrl(next.logoUrl);
          } else {
            setLoginArtUrl(next.loginArtUrl);
          }
          setLogoScaleState(next.logoScale);
          toast.success(kind === 'logo' ? 'Logo removed' : 'Login art removed');
          onAppInfoChanged();
        })
        .catch((err: unknown) => {
          console.error('Unable to remove branding asset', err);
          if (!mountedRef.current) return;
          toast.error(err instanceof Error ? err.message : 'Unable to remove branding asset.');
        })
        .finally(() => {
          inFlightRef.current = false;
          if (mountedRef.current) {
            setBusy(null);
          }
        });
    },
    [csrfToken, onAppInfoChanged, toast],
  );

  const flushScaleSave = useCallback(
    (scale: number): void => {
      if (!csrfToken) return;
      if (scaleInFlightRef.current) {
        pendingScaleRef.current = scale;
        return;
      }
      scaleInFlightRef.current = true;

      void setLogoScale(scale, csrfToken)
        .then((next) => {
          if (!mountedRef.current) return;
          if (pendingScaleRef.current === null) {
            setLogoScaleState(next.logoScale);
          }
          onAppInfoChanged();
        })
        .catch((err: unknown) => {
          console.error('Unable to update logo scale', err);
          if (!mountedRef.current) return;
          toast.error(err instanceof Error ? err.message : 'Unable to update logo scale.');
        })
        .finally(() => {
          scaleInFlightRef.current = false;
          const queued = pendingScaleRef.current;
          pendingScaleRef.current = null;
          if (mountedRef.current && queued !== null) {
            flushScaleSave(queued);
          }
        });
    },
    [csrfToken, onAppInfoChanged, toast],
  );

  const handleLogoScaleChange = useCallback(
    (scale: number): void => {
      setLogoScaleState(scale);
      flushScaleSave(scale);
    },
    [flushScaleSave],
  );

  if (!loaded) {
    return loadError ? (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-3 rounded-card border border-status-error/40 bg-status-error/10 p-3 text-xs text-status-error"
      >
        <span className="min-w-0 break-words">{loadError}</span>
        <button
          type="button"
          onClick={load}
          className="tape-deck-btn inline-flex h-11 items-center gap-1.5 px-3 text-micro text-ink-secondary"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Retry
        </button>
      </div>
    ) : (
      <div
        aria-label="Loading branding assets"
        className="grid animate-pulse grid-cols-1 gap-4 xl:grid-cols-2"
      >
        <div className="h-72 rounded-card border border-line-subtle bg-card p-3" />
        <div className="h-72 rounded-card border border-line-subtle bg-card p-3" />
      </div>
    );
  }

  return (
    <BrandingForm
      logoUrl={logoUrl}
      loginArtUrl={loginArtUrl}
      logoScale={logoScale}
      selectedFiles={selectedFiles}
      busy={busy}
      canEdit={csrfToken !== null}
      inputKeys={inputKeys}
      onFileChange={handleFileChange}
      onUpload={handleUpload}
      onRemove={handleRemove}
      onLogoScaleChange={handleLogoScaleChange}
    />
  );
}
