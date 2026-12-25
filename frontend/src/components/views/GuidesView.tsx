import { useEffect, useRef, useState } from 'react';
import type { GuidesConfigResponse } from '@homelobby/shared';
import {
  BookOpen,
  BookOpenText,
  Copy,
  Headphones,
  Music,
  ShieldCheck,
  Smartphone,
  TabletSmartphone,
} from 'lucide-react';
import { safeHref } from '../../lib';
import { copyText } from '../../services/clipboard';
import { PageFrame } from '../layout';
import { consumePendingOnboardingGuide } from '../../onboarding';
import { ToolButton, ViewToolbar } from '../ui';
import {
  ASK_ADMIN_SENDER_TEXT,
  GUIDE_IDS,
  KOBO_MAX_FILE_MB,
  KOBO_SECTIONS,
  buildGuideSteps,
  buildStaticGuideSteps,
  isGuideId,
  isStaticGuide,
  type GuideId,
  type GuideStep,
} from './guides';

export interface GuidesViewProps {
  readonly config: GuidesConfigResponse | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly initialGuide?: GuideId;
  /** Guides to offer, in tab order. Defaults to every guide. */
  readonly guides?: ReadonlyArray<GuideId>;
  readonly onOpenAccountSection: (section: 'ereaders' | 'security') => void;
}

interface GuideTab {
  readonly label: string;
  readonly heading: string;
  readonly icon: typeof BookOpen;
}

const GUIDE_TABS: Readonly<Record<GuideId, GuideTab>> = {
  kindle: { label: 'Kindle', heading: 'Send books to your Kindle', icon: BookOpen },
  kobo: { label: 'Kobo', heading: 'Send books to your Kobo', icon: TabletSmartphone },
  'audio-players': {
    label: 'Audio players',
    heading: 'Play downloaded audiobooks and podcast episodes',
    icon: Headphones,
  },
  'comic-readers': { label: 'Comic readers', heading: 'Read downloaded comics', icon: BookOpenText },
  'subsonic-apps': { label: 'Music apps', heading: 'Your music on your phone', icon: Music },
  authenticator: { label: 'Authenticator', heading: 'Set up an authenticator app', icon: ShieldCheck },
  'quick-connect': { label: 'Quick Connect', heading: 'Sign in with Jellyfin Quick Connect', icon: Smartphone },
};

function isEreaderGuide(guide: GuideId): boolean {
  return guide === 'kindle' || guide === 'kobo';
}

function SenderBox({ senderEmail }: { readonly senderEmail: string | null }): JSX.Element {
  const [copied, setCopied] = useState<boolean>(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  const handleCopy = (): void => {
    if (senderEmail === null) {
      return;
    }
    void copyText(senderEmail).then((outcome) => {
      setCopied(outcome === 'copied');
      setCopyError(
        outcome === 'copied'
          ? null
          : outcome === 'unavailable'
            ? 'Copy is not available in this browser. Select the address and copy it manually.'
            : 'Copy failed',
      );
    });
  };

  return (
    <div className="rounded-card border border-line-subtle bg-surface p-3">
      <p className="mb-2 text-micro font-semibold uppercase tracking-wider text-ink-secondary">
        Home Lobby sender address
      </p>
      {senderEmail === null ? (
        <p className="text-xs text-ink-secondary">{ASK_ADMIN_SENDER_TEXT}.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 break-all rounded-ctl border border-line bg-obsidian px-2.5 py-1.5 text-xs text-amber">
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
          className="flex gap-3 rounded-ctl border border-line-subtle bg-card px-3 py-2.5"
        >
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-ctl border border-amber/40 bg-amber/10 font-mono text-xs font-bold text-amber"
            aria-hidden="true"
          >
            {index + 1}
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <h3 className="text-xs font-semibold text-ink">{step.title}</h3>
            <p className="text-xs leading-relaxed text-ink-secondary">{step.text}</p>
            {step.links && step.links.length > 0 && (
              <ul className="flex flex-wrap gap-x-4 gap-y-1 pt-1" aria-label={`Links for ${step.title}`}>
                {step.links.map((link) => {
                  const href = safeHref(link.url);
                  return (
                    <li key={link.url}>
                      {href ? (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs text-amber underline underline-offset-2 hover:text-ink"
                        >
                          {link.label}
                        </a>
                      ) : (
                        <span className="text-xs text-ink-secondary">{link.label}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {step.action === 'open-security' && (
              <div className="pt-1">
                <ToolButton
                  icon={<ShieldCheck />}
                  label="Open security"
                  variant="accent"
                  onClick={() => onOpenAccountSection('security')}
                />
              </div>
            )}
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
  initialGuide,
  guides = GUIDE_IDS,
  onOpenAccountSection,
}: GuidesViewProps): JSX.Element {
  const [requested, setGuide] = useState<GuideId | undefined>(() => {
    const pending = consumePendingOnboardingGuide();
    return isGuideId(pending) ? pending : initialGuide;
  });
  // A guide this viewer cannot use falls back to the first one on offer.
  const guide: GuideId | undefined =
    requested !== undefined && guides.includes(requested) ? requested : guides[0];

  const lastInitialGuide = useRef<GuideId | undefined>(initialGuide);
  useEffect(() => {
    if (lastInitialGuide.current === initialGuide) return;
    lastInitialGuide.current = initialGuide;
    setGuide(initialGuide);
  }, [initialGuide]);

  const nav = (
    <ViewToolbar
      left={
        <div className="tape-transport-bay flex flex-wrap items-center gap-1" role="tablist" aria-label="Setup guides">
          {guides.map((id) => {
            const tab = GUIDE_TABS[id];
            const Icon = tab.icon;
            const isSelected = guide === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                data-active={isSelected ? 'true' : 'false'}
                onClick={() => setGuide(id)}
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

  const ereader = guide !== undefined && isEreaderGuide(guide);
  const steps =
    guide === undefined
      ? []
      : isStaticGuide(guide)
        ? buildStaticGuideSteps(guide)
        : config
          ? buildGuideSteps(guide, config)
          : [];

  return (
    <PageFrame nav={nav} ariaLabel="Setup guides">
      <div className="space-y-4 pb-4">
        {ereader && loading && !config && <p className="text-xs text-ink-secondary">Loading guide…</p>}
        {ereader && error && (
          <p role="alert" className="text-xs text-status-error">
            {error}
          </p>
        )}
        {guide !== undefined && (ereader ? config !== null : true) && (
          <>
            {ereader && config && !config.ereaderSendingEnabled && (
              <div
                role="note"
                className="rounded-card border border-amber/40 bg-amber/10 px-3 py-2.5 text-xs text-amber"
              >
                Email sending isn't set up on this server, so only the download and USB route applies.
              </div>
            )}

            {ereader && config?.ereaderSendingEnabled && <SenderBox senderEmail={config.senderEmail} />}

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
            ) : guide === 'kobo' ? (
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
                      <h3 id={headingId} className="text-sm font-semibold text-ink">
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
            ) : (
              <section aria-labelledby={`guide-${guide}-heading`} className="space-y-2">
                <h2
                  id={`guide-${guide}-heading`}
                  className="text-xs font-semibold uppercase tracking-wider text-ink-secondary"
                >
                  {GUIDE_TABS[guide].heading}
                </h2>
                <StepList steps={steps} onOpenAccountSection={onOpenAccountSection} />
              </section>
            )}

            <p className="text-micro text-ink-muted">
              {ereader
                ? 'Steps on Amazon/Kobo sites can change; last checked December 2026.'
                : 'App names and store pages can change; last checked December 2026.'}
            </p>
          </>
        )}
      </div>
    </PageFrame>
  );
}
