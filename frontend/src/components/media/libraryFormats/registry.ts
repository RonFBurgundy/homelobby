import type { ComponentType, ReactNode } from 'react';
import type { LibraryItemResponse } from '@homelobby/shared';

/** One format the library holds for a title: the shared server contract, discriminated on `format`. */
export type LibraryFormatEntry = LibraryItemResponse;

/** Save state and toggle a host owns for the entry it opened (so its saved-list state stays the source of truth). */
export interface LibrarySaveControl {
  readonly saved: boolean;
  readonly disabled?: boolean;
  readonly onToggle: () => void;
}

/** Host callbacks and flags every format section may use. Absent callbacks hide the matching control. */
export interface LibraryFormatContext {
  readonly csrfToken: string | null;
  readonly onSendToEreader?: (book: Extract<LibraryItemResponse, { format: 'ebook' }>['item']) => void;
  readonly sending?: boolean;
  readonly smtpConfigured?: boolean;
  readonly ereaderCount?: number;
  readonly onOpenAccount?: () => void;
  readonly onDownloadClick?: () => void;
  /** Host-owned save control; the panel applies it to the opened (primary) entry only. */
  readonly save?: LibrarySaveControl;
}

export interface LibraryFormatSection {
  readonly format: string;
  readonly label: string;
  readonly icon: ComponentType<{ className?: string }>;
  render(entry: LibraryFormatEntry, ctx: LibraryFormatContext): ReactNode;
}

const sections = new Map<string, LibraryFormatSection>();
const warnedFormats = new Set<string>();

/** Registers (or replaces) the section that renders one library format. */
export function registerLibraryFormatSection(section: LibraryFormatSection): void {
  sections.set(section.format, section);
  warnedFormats.delete(section.format);
}

export function getLibraryFormatSection(format: string): LibraryFormatSection | undefined {
  return sections.get(format);
}

/** Logs once per format that a library format has no registered section and is being skipped. */
export function warnMissingLibraryFormatSection(format: string): void {
  if (warnedFormats.has(format)) {
    return;
  }
  warnedFormats.add(format);
  console.warn(`[LibraryFormatsPanel] No section registered for library format "${format}"; skipping.`);
}
