import { useEffect, useRef, useState } from 'react';
import type { GuidesConfigResponse } from '@homelobby/shared';
import { BookOpen, Copy, TabletSmartphone } from 'lucide-react';
import { PageFrame } from '../layout';
import { consumePendingOnboardingGuide } from '../../onboarding';
import { ToolButton, ViewToolbar } from '../ui';
import {
  ASK_ADMIN_SENDER_TEXT,
  KOBO_MAX_FILE_MB,
  KOBO_SECTIONS,
  buildGuideSteps,
  isGuideId,
  type GuideId,
  type GuideStep,
} from './guides';

export interface GuidesViewProps {
  readonly config: GuidesConfigResponse | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly initialGuide?: GuideId;
  readonly onOpenAccountSection: (section: 'ereaders') => void;
}

const GUIDE_TABS: ReadonlyArray<{ readonly id: GuideId; readonly label: string; readonly icon: typeof BookOpen }> = [
  { id: 'kindle', label: 'Kindle', icon: BookOpen },
  { id: 'kobo', label: 'Kobo', icon: TabletSmartphone },
];

function SenderBox({ senderEmail }: { readonly senderEmail: string | null }): JSX.Element {
  const [copied, setCopied] = useState<boolean>(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  const handleCopy = (): void => {
    if (senderEmail === null) {
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.clipboard) {
      setCopyError('Copy is not available in this browser. Select the address and copy it manually.');
      return;
    }
    navigator.clipboard.writeText(senderEmail).then(
      () => {
        setCopied(true);
        setCopyError(null);
      },
      (err: unknown) => {
        setCopyError(err instanceof Error ? err.message : 'Copy failed');
      },
    );
  };

  return (
    <div className="rounded-[4px] border border-line-subtle bg-surface p-3">
      <p className="mb-2 text-micro font-semibold uppercase tracking-wider text-ink-secondary">
        Home Lobby sender address
      </p>
      {senderEmail === null ? (
        <p className="text-xs text-ink-secondary">{ASK_ADMIN_SENDER_TEXT}.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 break-all rounded-[3px] border border-line bg-obsidian px-2.5 py-1.5 text-xs text-amber">
            {senderEmail}
          </code>
          <ToolButton
            icon={<Copy />}
            label={copied ? 'Copied' : 'Copy'}
            ariaLabel="Copy sender address"
            onClick={handleCopy}
          />
        </div>
      )}
      {copyError && (
        <p role="alert" className="mt-2 text-xs text-status-error">
          {copyError}
        </p>
      )}
    </div>
  );
}

function StepList({
  steps,
  onOpenAccountSection,
}: {
  readonly steps: ReadonlyArray<GuideStep>;
  readonly onOpenAccountSection: GuidesViewProps['onOpenAccountSection'];
}): JSX.Element {
  return (
    <ol className="space-y-2">
      {steps.map((step, index) => (
        <li
          key={step.id}
          className="flex gap-3 rounded-[3px] border border-line-subtle bg-card px-3 py-2.5"
        >
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[3px] border border-amber/40 bg-amber/10 font-mono text-xs font-bold text-amber"
            aria-hidden="true"
          >
            {index + 1}
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <h3 className="text-xs font-semibold text-white">{step.title}</h3>
            <p className="text-xs leading-relaxed text-ink-secondary">{step.text}</p>
            {step.action === 'open-ereaders' && (
              <div className="pt-1">
                <ToolButton
                  icon={<BookOpen />}
                  label="Open e-Readers"
                  variant="accent"
                  onClick={() => onOpenAccountSection('ereaders')}
                />
              </div>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function GuidesView({
  config,
  loading,
  error,
  initialGuide = 'kindle',
  onOpenAccountSection,
}: GuidesViewProps): JSX.Element {
  const [guide, setGuide] = useState<GuideId>(() => {
    const pending = consumePendingOnboardingGuide();
    return isGuideId(pending) ? pending : initialGuide;
  });

  const lastInitialGuide = useRef<GuideId>(initialGuide);
  useEffect(() => {
    if (lastInitialGuide.current === initialGuide) return;
    lastInitialGuide.current = initialGuide;
    setGuide(initialGuide);
  }, [initialGuide]);

  const nav = (
    <ViewToolbar
      left={
        <div className="tape-transport-bay flex flex-wrap items-center gap-1" role="tablist" aria-label="Setup guides">
          {GUIDE_TABS.map((tab) => {
            const Icon = tab.icon;
            const isSelected = guide === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-active={isSelected ? 'true' : 'false'}
                onClick={() => setGuide(tab.id)}
                className="tape-deck-btn relative inline-flex h-8 items-center gap-1.5 whitespace-nowrap px-3 text-micro text-ink-secondary sm:text-xs"
              >
                {isSelected && <span className="tape-deck-indicator" aria-hidden="true" />}
                <Icon className="h-3.5 w-3.5 text-amber" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      }
      className="pt-2"
    />
  );

  const steps = config ? buildGuideSteps(guide, config) : [];

  return (
    <PageFrame nav={nav} ariaLabel="Kindle and Kobo setup guides">
      <div className="space-y-4 pb-4">
        {loading && !config && <p className="text-xs text-ink-secondary">Loading guide...</p>}
        {error && (
          <p role="alert" className="text-xs text-status-error">
            {error}
          </p>
        )}
        {config && (
          <>
            {!config.ereaderSendingEnabled && (
              <div
                role="note"
                className="rounded-[4px] border border-amber/40 bg-amber/10 px-3 py-2.5 text-xs text-amber"
              >
                Email sending isn't set up on this server, so only the download and USB route applies.
              </div>
            )}

            {config.ereaderSendingEnabled && <SenderBox senderEmail={config.senderEmail} />}

            {guide === 'kindle' ? (
              <section aria-labelledby="guide-kindle-heading" className="space-y-2">
                <h2
                  id="guide-kindle-heading"
                  className="text-xs font-semibold uppercase tracking-wider text-ink-secondary"
                >
                  Send books to your Kindle
                </h2>
                <StepList steps={steps} onOpenAccountSection={onOpenAccountSection} />
              </section>
            ) : (
              <div className="space-y-4">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
                  Send books to your Kobo
                </h2>
                {KOBO_SECTIONS.map((section) => {
                  const sectionSteps = steps.filter((step) => step.section === section.id);
                  if (sectionSteps.length === 0) {
                    return null;
                  }
                  const headingId = `guide-kobo-${section.id}-heading`;
                  return (
                    <section key={section.id} aria-labelledby={headingId} className="space-y-2">
                      <h3 id={headingId} className="text-sm font-semibold text-white">
                        {section.heading}
                      </h3>
                      <StepList steps={sectionSteps} onOpenAccountSection={onOpenAccountSection} />
                    </section>
                  );
                })}
                <p className="text-micro text-ink-muted">
                  Kobo accepts files up to {KOBO_MAX_FILE_MB} MB.
                </p>
              </div>
            )}

            <p className="text-micro text-ink-muted">
              Steps on Amazon/Kobo sites can change; last checked December 2026.
            </p>
          </>
        )}
      </div>
    </PageFrame>
  );
}
