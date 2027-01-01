import { createElement, useEffect, useId, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { safeHref } from '../../lib';
import {
  ConfirmButton,
  OverflowMenu,
  STATUS_TONE_CLASSES,
  StatusChip,
  ToolButton,
  type OverflowMenuItem,
  type StatusTone,
  type ToolButtonVariant,
} from '../../components/ui';
import type {
  QuotaLookup,
  TitleActionContext,
  TitleActionGroup,
  TitleActionId,
  TitleActionItem,
} from '../types';

/**
 * Canonical order shared by `TitleToolRow` (title windows) and `RowActions` (list rows):
 * primary -> save -> report-issue -> open-in-app -> trailer -> copy-link -> send-to-ereader -> anything else.
 */
export const TOOL_ROW_ORDER: Readonly<Record<TitleActionId, number>> = {
  'open-detail': 5,
  request: 10,
  'choose-seasons': 11,
  'request-4k': 12,
  'request-options': 13,
  'request-missing-format': 15,
  download: 20,
  'open-library': 24,
  'view-request': 26,
  'edit-seasons': 28,
  'cancel-request': 30,
  save: 40,
  'report-issue': 50,
  'open-in-app': 60,
  trailer: 70,
  'copy-link': 80,
  'send-to-ereader': 85,
  'open-series': 90,
  'open-author': 92,
  'open-artist': 94,
  'taste-feedback': 96,
};

const REQUEST_GROUP_IDS: ReadonlySet<TitleActionId> = new Set([
  'request',
  'choose-seasons',
  'request-4k',
  'request-options',
  'request-missing-format',
  'view-request',
  'edit-seasons',
  'cancel-request',
]);

const CONSUME_GROUP_IDS: ReadonlySet<TitleActionId> = new Set([
  'download',
  'open-library',
]);

/** Resolves which window layout group an action belongs to (`request`, `consume`, or `tool`). */
export function actionGroupOf(item: TitleActionItem): TitleActionGroup {
  if (item.group !== undefined) {
    return item.group;
  }
  if (REQUEST_GROUP_IDS.has(item.id)) {
    return 'request';
  }
  if (CONSUME_GROUP_IDS.has(item.id)) {
    return 'consume';
  }
  return 'tool';
}

export function orderToolRowItems(items: readonly TitleActionItem[]): TitleActionItem[] {
  return [...items].sort((a, b) => {
    const rankA = TOOL_ROW_ORDER[a.id];
    const rankB = TOOL_ROW_ORDER[b.id];
    if (rankA !== rankB) return rankA - rankB;
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });
}

function orderByPriorityThenRank(items: readonly TitleActionItem[]): TitleActionItem[] {
  return [...items].sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    const rankA = TOOL_ROW_ORDER[a.id];
    const rankB = TOOL_ROW_ORDER[b.id];
    if (rankA !== rankB) return rankA - rankB;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });
}

export interface SplitActionModel {
  readonly group: 'request' | 'consume';
  readonly primary: TitleActionItem;
  readonly menuItems: readonly OverflowMenuItem[];
  readonly menuLabel: string;
}

export interface WindowToolRowsModel {
  readonly request: SplitActionModel | null;
  readonly consume: SplitActionModel | null;
  readonly tools: readonly TitleActionItem[];
}

export function actionToMenuItem(
  item: TitleActionItem,
  ctx: Pick<TitleActionContext, 'toast'>,
): OverflowMenuItem {
  const Icon = item.icon;
  return {
    key: item.menuKey ?? item.id,
    label: item.label,
    title: item.description ?? item.ariaLabel ?? item.label,
    icon: createElement(Icon, { className: 'h-3.5 w-3.5' }),
    variant: item.variant ?? 'default',
    ...(item.confirm ? { confirm: true } : {}),
    ...(item.confirmLabel !== undefined ? { confirmLabel: item.confirmLabel } : {}),
    disabled: item.availability.state === 'disabled' || Boolean(item.busy),
    onSelect: () => {
      if (item.href !== undefined) {
        const resolvedHref = safeHref(item.href);
        if (resolvedHref !== undefined && typeof window !== 'undefined') {
          if (item.external) {
            window.open(resolvedHref, '_blank', 'noopener,noreferrer');
          } else {
            window.location.assign(resolvedHref);
          }
        }
      }
      if (item.confirm) {
        return executeTitleAction(item, ctx);
      }
      runTitleAction(item, ctx);
      return undefined;
    },
  };
}

/** A confirming action keeps the two-tap step on every sub entry, matching `ActionControl`. */
function subMenuItems(item: TitleActionItem): readonly OverflowMenuItem[] {
  const subs = item.menuItems ?? [];
  if (!item.confirm) {
    return subs;
  }
  return subs.map((sub) => {
    const confirmLabel = sub.confirmLabel ?? item.confirmLabel;
    return { ...sub, confirm: true, ...(confirmLabel !== undefined ? { confirmLabel } : {}) };
  });
}

function collapseSplitGroup(
  group: 'request' | 'consume',
  items: readonly TitleActionItem[],
  ctx: Pick<TitleActionContext, 'toast'>,
  menuLabel: string,
): SplitActionModel | null {
  if (items.length === 0) {
    return null;
  }
  const ordered = orderByPriorityThenRank(items);
  // A pending item keeps its place, so the buttons do not move when its answer arrives.
  const slotted = ordered.filter((item) => item.availability.state === 'enabled' || item.pending);
  if (slotted.length === 0) {
    const firstDisabled = ordered.find((item) => item.availability.state === 'disabled');
    if (!firstDisabled) {
      return null;
    }
    return { group, primary: firstDisabled, menuItems: subMenuItems(firstDisabled), menuLabel };
  }

  let primary = slotted[0]!;
  const menuItems: OverflowMenuItem[] = [];

  if (primary.menuItems && primary.menuItems.length > 0) {
    if (primary.onRun === undefined && primary.href === undefined && primary.menuItems.length > 1) {
      const [firstSub, ...restSubs] = subMenuItems(primary);
      const { menuItems: _droppedMenu, ...primaryRest } = primary;
      primary = {
        ...primaryRest,
        label: firstSub!.label,
        ariaLabel: firstSub!.label,
        onRun: firstSub!.onSelect,
        confirm: Boolean(firstSub!.confirm),
        confirmLabel: firstSub!.confirmLabel,
      };
      menuItems.push(...restSubs);
    } else {
      menuItems.push(...subMenuItems(primary));
    }
  }

  for (const extra of slotted.slice(1)) {
    if (extra.menuItems && extra.menuItems.length > 0) {
      menuItems.push(...subMenuItems(extra));
    } else {
      menuItems.push(actionToMenuItem(extra, ctx));
    }
  }

  return { group, primary, menuItems, menuLabel };
}

function toMultiFormatToolItem(item: TitleActionItem): TitleActionItem {
  if (!item.menuItems || item.menuItems.length === 0) {
    return item;
  }
  const { menuItems: _droppedMenu, href: _droppedHref, download: _droppedDl, ...rest } = item;
  return {
    ...rest,
    label: 'Download formats',
    ariaLabel: 'Choose format to download',
    onRun: () => {
      if (typeof document !== 'undefined') {
        const panel = document.querySelector('section[aria-label="Formats"]');
        panel?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
      }
    },
  };
}

/**
 * Partitions resolved `window` actions into at most two rows:
 * Row 1: collapsed Request split button, OR (when nothing is requestable) the single primary Consume split button.
 * Row 2: icon-only secondary tools (including Consume actions when Request is present) in canonical fixed order.
 */
export function buildWindowToolRows(
  items: readonly TitleActionItem[],
  ctx: Pick<TitleActionContext, 'toast'>,
): WindowToolRowsModel {
  const requestItems: TitleActionItem[] = [];
  const consumeItems: TitleActionItem[] = [];
  const toolItems: TitleActionItem[] = [];

  for (const item of items) {
    const group = actionGroupOf(item);
    if (group === 'request') {
      requestItems.push(item);
    } else if (group === 'consume') {
      consumeItems.push(item);
    } else {
      toolItems.push(item);
    }
  }

  const request = collapseSplitGroup('request', requestItems, ctx, 'More request options');
  if (request !== null) {
    for (const consumeItem of consumeItems) {
      toolItems.push(toMultiFormatToolItem(consumeItem));
    }
    return {
      request,
      consume: null,
      tools: orderToolRowItems(toolItems),
    };
  }

  return {
    request: null,
    consume: collapseSplitGroup('consume', consumeItems, ctx, 'More format options'),
    tools: orderToolRowItems(toolItems),
  };
}

const VARIANT_CLASSES: Record<ToolButtonVariant, string> = {
  default: 'text-ink-secondary hover:text-amber',
  danger: 'text-ink-secondary hover:text-status-error',
  accent: 'text-amber',
};

export function errorMessageFrom(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return fallback;
}

/** Runs a command action's `onRun`, routing errors to `ctx.toast.error` and rethrowing for confirm buttons. */
export function executeTitleAction(
  item: TitleActionItem,
  ctx: Pick<TitleActionContext, 'toast'>,
): Promise<void> | void {
  if (!item.onRun || item.availability.state !== 'enabled' || item.busy) {
    return undefined;
  }
  const fallback = `Unable to complete ${item.label.toLowerCase()}.`;
  try {
    const result = item.onRun();
    if (result instanceof Promise) {
      return result.catch((err: unknown) => {
        ctx.toast.error(errorMessageFrom(err, fallback));
        throw err;
      });
    }
    return undefined;
  } catch (err: unknown) {
    ctx.toast.error(errorMessageFrom(err, fallback));
    throw err;
  }
}

/** Runs a command action's `onRun` and routes sync throws or rejected Promises to `ctx.toast.error`. */
export function runTitleAction(
  item: TitleActionItem,
  ctx: Pick<TitleActionContext, 'toast'>,
): void {
  try {
    const result = executeTitleAction(item, ctx);
    if (result instanceof Promise) {
      void result.catch(() => undefined);
    }
  } catch {
    // Error already reported to ctx.toast.error by executeTitleAction.
  }
}

export function resolveActionVariant(item: TitleActionItem): ToolButtonVariant {
  if (item.variant === 'danger') {
    return 'danger';
  }
  if (item.active) {
    return 'accent';
  }
  return item.variant ?? 'default';
}

export function ActionIcon({ item }: { readonly item: TitleActionItem }): JSX.Element {
  if (item.busy) {
    return <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />;
  }
  const Icon = item.icon;
  const activeFill = item.id === 'save' && item.active ? ' fill-amber/25 text-amber' : '';
  return <Icon className={`h-3.5 w-3.5${activeFill}`} aria-hidden="true" />;
}

export interface SplitActionButtonProps {
  readonly model: SplitActionModel;
  readonly ctx: Pick<TitleActionContext, 'toast'>;
  readonly quotas?: QuotaLookup;
}

/**
 * Tactile tape-deck split button: main key runs the default action (or opens the menu for
 * status-only defaults like `'Requested'`), paired with a portaled caret `OverflowMenu` when
 * secondary options exist. Limited quotas render as a compact badge inside the button.
 */
export function SplitActionButton({ model, ctx, quotas }: SplitActionButtonProps): JSX.Element {
  const { group, primary, menuItems, menuLabel } = model;
  const [menuOpen, setMenuOpen] = useState<boolean>(false);
  const reasonId = useId();
  const variant = resolveActionVariant(primary);
  const disabledReason =
    primary.availability.state === 'disabled' ? primary.availability.reason : undefined;
  const isDisabled = primary.availability.state === 'disabled';
  const isBusy = Boolean(primary.busy);
  const ariaLabel = primary.ariaLabel ?? primary.label;
  const hasMenu = menuItems.length > 0;
  const activeClass = primary.active ? ' border-amber/60 text-amber' : '';
  const splitLeftClass = hasMenu ? ' rounded-r-none' : '';
  const mainTogglesMenu = hasMenu && primary.onRun === undefined && primary.href === undefined;
  // The menu only closes itself when nothing is left to own it.
  useEffect(() => {
    if (!hasMenu) setMenuOpen(false);
  }, [hasMenu]);
  const quotaBadge =
    primary.quota && quotas ? formatLimitedQuota(primary.quota, quotas) : null;
  const quotaSuffix =
    quotaBadge !== null ? (
      <span
        title={quotaBadge.title}
        className={`ml-0.5 rounded-ctl border px-1.5 py-0.5 font-mono text-micro font-semibold leading-none ${STATUS_TONE_CLASSES[quotaBadge.tone]}`}
      >
        {quotaBadge.label}
      </span>
    ) : null;

  let mainControl: JSX.Element;
  let effectiveReason = disabledReason ?? primary.description;

  if (primary.href !== undefined) {
    const resolvedHref = safeHref(primary.href);
    effectiveReason =
      disabledReason ?? (resolvedHref === undefined ? 'Link unavailable' : undefined);
    if (isDisabled || isBusy || resolvedHref === undefined) {
      mainControl = (
        <button
          type="button"
          disabled
          title={effectiveReason}
          aria-label={ariaLabel}
          aria-busy={isBusy ? 'true' : undefined}
          aria-describedby={effectiveReason ? reasonId : undefined}
          className={`tape-deck-btn inline-flex h-9 items-center gap-1.5 px-3 text-xs disabled:opacity-50 ${VARIANT_CLASSES[variant]}${activeClass}${splitLeftClass}`}
        >
          <span
            className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5"
            aria-hidden="true"
          >
            <ActionIcon item={primary} />
          </span>
          <span>{primary.label}</span>
          {quotaSuffix}
        </button>
      );
    } else {
      mainControl = (
        <a
          href={resolvedHref}
          aria-label={ariaLabel}
          target={primary.external ? '_blank' : undefined}
          rel={primary.external ? 'noopener noreferrer' : undefined}
          download={primary.download ? true : undefined}
          onClick={primary.onRun ? () => runTitleAction(primary, ctx) : undefined}
          className={`tape-deck-btn inline-flex h-9 items-center gap-1.5 px-3 text-xs ${VARIANT_CLASSES[variant]}${activeClass}${splitLeftClass}`}
        >
          <span
            className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5"
            aria-hidden="true"
          >
            <ActionIcon item={primary} />
          </span>
          <span>{primary.label}</span>
          {quotaSuffix}
        </a>
      );
    }
  } else if (primary.confirm && !mainTogglesMenu) {
    const PrimaryIcon = primary.icon;
    mainControl = (
      <ConfirmButton
        ref={primary.buttonRef}
        disabled={isDisabled}
        busy={isBusy}
        busyLabel={primary.label}
        variant={variant}
        size="md"
        title={effectiveReason}
        ariaLabel={ariaLabel}
        ariaDescribedBy={effectiveReason ? reasonId : undefined}
        confirmLabel={primary.confirmLabel ?? 'Are you sure?'}
        onConfirm={() => executeTitleAction(primary, ctx)}
        className={`tape-deck-btn inline-flex h-9 items-center gap-1.5 px-3 text-xs disabled:opacity-50 ${VARIANT_CLASSES[variant]}${activeClass}${splitLeftClass}`}
      >
        <span
          className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5"
          aria-hidden="true"
        >
          <PrimaryIcon className="h-3.5 w-3.5" />
        </span>
        <span>{primary.label}</span>
        {quotaSuffix}
      </ConfirmButton>
    );
  } else {
    mainControl = (
      <button
        ref={primary.buttonRef}
        type="button"
        disabled={isDisabled || isBusy}
        title={effectiveReason}
        aria-label={ariaLabel}
        aria-busy={isBusy ? 'true' : undefined}
        aria-pressed={primary.active}
        aria-expanded={primary.ariaExpanded}
        aria-controls={primary.ariaControls}
        aria-describedby={effectiveReason ? reasonId : undefined}
        onClick={() => {
          if (mainTogglesMenu) {
            setMenuOpen((prev) => !prev);
          } else {
            runTitleAction(primary, ctx);
          }
        }}
        className={`tape-deck-btn inline-flex h-9 items-center gap-1.5 px-3 text-xs disabled:opacity-50 ${VARIANT_CLASSES[variant]}${activeClass}${splitLeftClass}`}
      >
        <span
          className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5"
          aria-hidden="true"
        >
          <ActionIcon item={primary} />
        </span>
        <span>{primary.label}</span>
        {quotaSuffix}
      </button>
    );
  }

  return (
    <span data-split-button={group} className="inline-flex items-stretch">
      {mainControl}
      {hasMenu ? (
        <OverflowMenu
          label={menuLabel}
          items={menuItems}
          triggerVariant="caret"
          allowSingleItemMenu
          disabled={isBusy && !primary.pending}
          open={menuOpen}
          onOpenChange={setMenuOpen}
          triggerClassName={`rounded-l-none -ml-px ${VARIANT_CLASSES[variant]}${activeClass}`}
        />
      ) : null}
      {effectiveReason ? (
        <span id={reasonId} className="sr-only">
          {effectiveReason}
        </span>
      ) : null}
    </span>
  );
}

export interface ActionControlProps {
  readonly item: TitleActionItem;
  readonly ctx: Pick<TitleActionContext, 'toast'>;
  /** Compact height/padding (`Modal.headerActions`, `ArtCard.tools`, `ListRow.tools`). */
  readonly compact?: boolean;
  /** Icon-only square control (label becomes aria-label + tooltip). */
  readonly iconOnly?: boolean;
  /** Size for icon-only controls (`md` = h-9 w-9 window tool keys; `sm` = h-8 w-8 compact). */
  readonly iconSize?: 'sm' | 'md';
  /** Show text label at all viewport widths (used in `TitleFormatActions`). */
  readonly showLabelAlways?: boolean;
}

interface ConfirmActionButtonProps {
  readonly icon: JSX.Element;
  readonly label: string;
  readonly ariaLabel: string;
  readonly confirmLabel: string;
  readonly variant: ToolButtonVariant;
  readonly disabled: boolean;
  readonly busy: boolean;
  readonly title?: string;
  readonly ariaDescribedBy?: string;
  readonly compact: boolean;
  readonly iconOnly: boolean;
  readonly iconSize: 'sm' | 'md';
  readonly showLabelAlways: boolean;
  readonly activeClass: string;
  readonly onConfirm: () => void | Promise<void>;
}

function ConfirmActionButton({
  icon,
  label,
  ariaLabel,
  confirmLabel,
  variant,
  disabled,
  busy,
  title,
  ariaDescribedBy,
  compact,
  iconOnly,
  iconSize,
  showLabelAlways,
  activeClass,
  onConfirm,
}: ConfirmActionButtonProps): JSX.Element {
  const iconDimClass = iconSize === 'md' ? 'h-9 w-9' : 'h-8 w-8';
  if (iconOnly) {
    return (
      <ConfirmButton
        iconOnly
        size={iconSize}
        disabled={disabled}
        busy={busy}
        variant={variant}
        title={title ?? ariaLabel}
        ariaLabel={ariaLabel}
        ariaDescribedBy={ariaDescribedBy}
        confirmLabel={confirmLabel}
        onConfirm={onConfirm}
        className={`tape-deck-btn inline-flex ${iconDimClass} shrink-0 items-center justify-center px-0 disabled:opacity-50 ${VARIANT_CLASSES[variant]}${activeClass}`}
      >
        <span
          className={`inline-flex shrink-0 items-center justify-center ${
            iconSize === 'md'
              ? 'h-4 w-4 [&>svg]:h-4 [&>svg]:w-4'
              : 'h-3.5 w-3.5 [&>svg]:h-3.5 [&>svg]:w-3.5'
          }`}
          aria-hidden="true"
        >
          {icon}
        </span>
      </ConfirmButton>
    );
  }

  if (showLabelAlways) {
    return (
      <ConfirmButton
        size="md"
        disabled={disabled}
        busy={busy}
        busyLabel={label}
        variant={variant}
        title={title}
        ariaLabel={ariaLabel}
        ariaDescribedBy={ariaDescribedBy}
        confirmLabel={confirmLabel}
        onConfirm={onConfirm}
        className={`tape-deck-btn inline-flex h-9 items-center gap-1.5 px-3 text-xs disabled:opacity-50 ${VARIANT_CLASSES[variant]}${activeClass}`}
      >
        <span
          className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5"
          aria-hidden="true"
        >
          {icon}
        </span>
        <span>{label}</span>
      </ConfirmButton>
    );
  }

  const compactSizeClass = compact
    ? 'h-8 min-h-0 shrink-0 px-2 sm:px-2.5'
    : 'min-h-[40px] sm:min-h-0 px-2.5 py-1';
  return (
    <ConfirmButton
      size={compact ? 'sm' : 'md'}
      disabled={disabled}
      busy={busy}
      busyLabel={label}
      variant={variant}
      title={title}
      ariaLabel={ariaLabel}
      ariaDescribedBy={ariaDescribedBy}
      confirmLabel={confirmLabel}
      onConfirm={onConfirm}
      className={`tape-deck-btn inline-flex items-center gap-1 text-tiny disabled:opacity-50 ${compactSizeClass} ${VARIANT_CLASSES[variant]}${activeClass}`}
    >
      <span
        className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5"
        aria-hidden="true"
      >
        {icon}
      </span>
      <span className="hidden sm:inline">{label}</span>
    </ConfirmButton>
  );
}

/**
 * Renders a single `TitleActionItem` as a safe `<a>` (when `href` is set),
 * flattened buttons (when `menuItems` is set), or a `<ToolButton>` / tape-deck `<button>`.
 * Enforces disabled-with-reason (`title` + `sr-only`), busy spinner, and active/amber pressed state.
 */
export function ActionControl({
  item,
  ctx,
  compact = false,
  iconOnly = false,
  iconSize = 'sm',
  showLabelAlways = false,
}: ActionControlProps): JSX.Element {
  const reasonId = useId();
  const variant = resolveActionVariant(item);
  const disabledReason =
    item.availability.state === 'disabled' ? item.availability.reason : undefined;
  const isDisabled = item.availability.state === 'disabled';
  const isBusy = Boolean(item.busy);
  const ariaLabel = item.ariaLabel ?? item.label;
  const iconDimClass = iconSize === 'md' ? 'h-9 w-9' : 'h-8 w-8';
  const activeClass = item.active ? ' border-amber/60 text-amber' : '';

  if (item.menuItems && item.menuItems.length > 0) {
    return (
      <>
        {item.menuItems.map((sub) => {
          const subDisabled = isDisabled || isBusy || Boolean(sub.disabled);
          const subTitle = disabledReason ?? sub.title ?? sub.label;
          const needsConfirm = Boolean(sub.confirm || item.confirm);
          const subVariant = sub.variant ?? variant;
          if (needsConfirm) {
            return (
              <ConfirmActionButton
                key={sub.key}
                icon={<>{sub.icon ?? <ActionIcon item={item} />}</>}
                label={sub.label}
                ariaLabel={sub.label}
                confirmLabel={sub.confirmLabel ?? item.confirmLabel ?? 'Are you sure?'}
                variant={subVariant}
                disabled={subDisabled}
                busy={isBusy}
                title={subTitle}
                ariaDescribedBy={disabledReason ? reasonId : undefined}
                compact={compact}
                iconOnly={iconOnly}
                iconSize={iconSize}
                showLabelAlways={showLabelAlways}
                activeClass={activeClass}
                onConfirm={sub.onSelect}
              />
            );
          }
          if (iconOnly) {
            return (
              <button
                key={sub.key}
                type="button"
                disabled={subDisabled}
                title={subTitle}
                aria-label={sub.label}
                aria-busy={isBusy ? 'true' : undefined}
                aria-describedby={disabledReason ? reasonId : undefined}
                onClick={sub.onSelect}
                className={`tape-deck-btn inline-flex ${iconDimClass} shrink-0 items-center justify-center px-0 disabled:opacity-50 ${VARIANT_CLASSES[variant]}${activeClass}`}
              >
                <span
                  className="inline-flex h-4 w-4 shrink-0 items-center justify-center [&>svg]:h-4 [&>svg]:w-4"
                  aria-hidden="true"
                >
                  {sub.icon ?? <ActionIcon item={item} />}
                </span>
              </button>
            );
          }
          if (showLabelAlways) {
            return (
              <button
                key={sub.key}
                type="button"
                disabled={subDisabled}
                title={subTitle}
                aria-label={sub.label}
                aria-busy={isBusy ? 'true' : undefined}
                aria-describedby={disabledReason ? reasonId : undefined}
                onClick={sub.onSelect}
                className={`tape-deck-btn inline-flex h-9 items-center gap-1.5 px-3 text-xs disabled:opacity-50 ${VARIANT_CLASSES[variant]}`}
              >
                <span
                  className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5"
                  aria-hidden="true"
                >
                  {sub.icon ?? <ActionIcon item={item} />}
                </span>
                <span>{sub.label}</span>
              </button>
            );
          }
          return (
            <ToolButton
              key={sub.key}
              compact={compact}
              iconOnly={iconOnly}
              icon={sub.icon ?? <ActionIcon item={item} />}
              label={sub.label}
              ariaLabel={sub.label}
              variant={variant}
              busy={isBusy}
              disabled={subDisabled}
              title={subTitle}
              ariaDescribedBy={disabledReason ? reasonId : undefined}
              onClick={sub.onSelect}
            />
          );
        })}
        {disabledReason ? (
          <span id={reasonId} className="sr-only">
            {disabledReason}
          </span>
        ) : null}
      </>
    );
  }

  if (item.href !== undefined) {
    const resolvedHref = safeHref(item.href);
    const effectiveReason =
      disabledReason ?? (resolvedHref === undefined ? 'Link unavailable' : undefined);

    if (isDisabled || isBusy || resolvedHref === undefined) {
      if (iconOnly) {
        return (
          <>
            <button
              type="button"
              disabled
              title={effectiveReason ?? ariaLabel}
              aria-label={ariaLabel}
              aria-busy={isBusy ? 'true' : undefined}
              aria-describedby={effectiveReason ? reasonId : undefined}
              className={`tape-deck-btn inline-flex ${iconDimClass} shrink-0 items-center justify-center px-0 disabled:opacity-50 ${VARIANT_CLASSES[variant]}${activeClass}`}
            >
              <span
                className="inline-flex h-4 w-4 shrink-0 items-center justify-center [&>svg]:h-4 [&>svg]:w-4"
                aria-hidden="true"
              >
                <ActionIcon item={item} />
              </span>
            </button>
            {effectiveReason ? (
              <span id={reasonId} className="sr-only">
                {effectiveReason}
              </span>
            ) : null}
          </>
        );
      }

      if (showLabelAlways) {
        return (
          <>
            <button
              type="button"
              disabled
              title={effectiveReason}
              aria-label={ariaLabel}
              aria-busy={isBusy ? 'true' : undefined}
              aria-describedby={effectiveReason ? reasonId : undefined}
              className={`tape-deck-btn inline-flex h-9 items-center gap-1.5 px-3 text-xs disabled:opacity-50 ${VARIANT_CLASSES[variant]}`}
            >
              <span
                className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5"
                aria-hidden="true"
              >
                <ActionIcon item={item} />
              </span>
              <span>{item.label}</span>
            </button>
            {effectiveReason ? (
              <span id={reasonId} className="sr-only">
                {effectiveReason}
              </span>
            ) : null}
          </>
        );
      }

      return (
        <>
          <ToolButton
            compact={compact}
            iconOnly={iconOnly}
            disabled
            busy={isBusy}
            variant={variant}
            icon={<ActionIcon item={item} />}
            label={item.label}
            ariaLabel={ariaLabel}
            title={effectiveReason}
            ariaDescribedBy={effectiveReason ? reasonId : undefined}
            onClick={() => undefined}
          />
          {effectiveReason ? (
            <span id={reasonId} className="sr-only">
              {effectiveReason}
            </span>
          ) : null}
        </>
      );
    }

    const sizeClass = showLabelAlways
      ? 'h-9 gap-1.5 px-3 text-xs'
      : iconOnly
        ? `${iconDimClass} shrink-0 justify-center px-0`
        : compact
          ? 'h-8 min-h-0 shrink-0 gap-1 px-2 text-tiny sm:px-2.5'
          : 'min-h-[40px] gap-1 px-2.5 py-1 text-tiny sm:min-h-0';

    return (
      <a
        href={resolvedHref}
        aria-label={ariaLabel}
        title={iconOnly ? ariaLabel : undefined}
        target={item.external ? '_blank' : undefined}
        rel={item.external ? 'noopener noreferrer' : undefined}
        download={item.download ? true : undefined}
        onClick={item.onRun ? () => runTitleAction(item, ctx) : undefined}
        className={`tape-deck-btn inline-flex items-center ${sizeClass} ${VARIANT_CLASSES[variant]}${activeClass}`}
      >
        <span
          className={`inline-flex shrink-0 items-center justify-center ${
            iconOnly && iconSize === 'md'
              ? 'h-4 w-4 [&>svg]:h-4 [&>svg]:w-4'
              : 'h-3.5 w-3.5 [&>svg]:h-3.5 [&>svg]:w-3.5'
          }`}
          aria-hidden="true"
        >
          <ActionIcon item={item} />
        </span>
        {iconOnly ? null : (
          <span className={showLabelAlways ? undefined : 'hidden sm:inline'}>{item.label}</span>
        )}
      </a>
    );
  }

  if (item.confirm) {
    const Icon = item.icon;
    const note = disabledReason ?? item.description;
    return (
      <>
        <ConfirmActionButton
          icon={<Icon className="h-3.5 w-3.5" />}
          label={item.label}
          ariaLabel={ariaLabel}
          confirmLabel={item.confirmLabel ?? 'Are you sure?'}
          variant={variant}
          disabled={isDisabled}
          busy={isBusy}
          title={note}
          ariaDescribedBy={note ? reasonId : undefined}
          compact={compact}
          iconOnly={iconOnly}
          iconSize={iconSize}
          showLabelAlways={showLabelAlways}
          activeClass={activeClass}
          onConfirm={() => executeTitleAction(item, ctx)}
        />
        {note ? (
          <span id={reasonId} className="sr-only">
            {note}
          </span>
        ) : null}
      </>
    );
  }

  if (iconOnly) {
    return (
      <>
        <button
          type="button"
          disabled={isDisabled || isBusy}
          title={disabledReason ?? ariaLabel}
          aria-label={ariaLabel}
          aria-busy={isBusy ? 'true' : undefined}
          aria-pressed={item.active}
          aria-describedby={disabledReason ? reasonId : undefined}
          onClick={() => runTitleAction(item, ctx)}
          className={`tape-deck-btn inline-flex ${iconDimClass} shrink-0 items-center justify-center px-0 disabled:opacity-50 ${VARIANT_CLASSES[variant]}${activeClass}`}
        >
          <span
            className={`inline-flex shrink-0 items-center justify-center ${
              iconSize === 'md'
                ? 'h-4 w-4 [&>svg]:h-4 [&>svg]:w-4'
                : 'h-3.5 w-3.5 [&>svg]:h-3.5 [&>svg]:w-3.5'
            }`}
            aria-hidden="true"
          >
            <ActionIcon item={item} />
          </span>
        </button>
        {disabledReason ? (
          <span id={reasonId} className="sr-only">
            {disabledReason}
          </span>
        ) : null}
      </>
    );
  }

  if (showLabelAlways) {
    return (
      <>
        <button
          type="button"
          disabled={isDisabled || isBusy}
          title={disabledReason}
          aria-label={ariaLabel}
          aria-busy={isBusy ? 'true' : undefined}
          aria-pressed={item.active}
          aria-describedby={disabledReason ? reasonId : undefined}
          onClick={() => runTitleAction(item, ctx)}
          className={`tape-deck-btn inline-flex h-9 items-center gap-1.5 px-3 text-xs disabled:opacity-50 ${VARIANT_CLASSES[variant]}${activeClass}`}
        >
          <span
            className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-3.5 [&>svg]:w-3.5"
            aria-hidden="true"
          >
            <ActionIcon item={item} />
          </span>
          <span>{item.label}</span>
        </button>
        {disabledReason ? (
          <span id={reasonId} className="sr-only">
            {disabledReason}
          </span>
        ) : null}
      </>
    );
  }

  return (
    <>
      <ToolButton
        compact={compact}
        iconOnly={iconOnly}
        icon={<ActionIcon item={item} />}
        label={item.label}
        ariaLabel={ariaLabel}
        variant={variant}
        busy={isBusy}
        disabled={isDisabled}
        title={disabledReason}
        ariaDescribedBy={disabledReason ? reasonId : undefined}
        ariaPressed={item.active}
        onClick={() => runTitleAction(item, ctx)}
      />
      {disabledReason ? (
        <span id={reasonId} className="sr-only">
          {disabledReason}
        </span>
      ) : null}
    </>
  );
}

function formatLimitedQuota(
  quota: { readonly integration: string; readonly kind: string },
  quotas: QuotaLookup,
): { readonly label: string; readonly tone: StatusTone; readonly title: string } | null {
  const entry = quotas.get(quota.integration, quota.kind);
  if (entry === null) {
    return null;
  }
  const { limit, used, remaining, days, restricted } = entry.bucket;
  if (limit === null) {
    return null;
  }
  const left = remaining ?? Math.max(0, limit - used);
  const tone: StatusTone = restricted || left === 0 ? 'error' : left <= 1 ? 'attention' : 'neutral';
  const windowText = days === null ? '' : ` in the last ${days} days`;
  return {
    label: `${left}/${limit} left`,
    tone,
    title: `${entry.label}: ${used} of ${limit} used${windowText}`,
  };
}

export function QuotaStatusBadge({
  quota,
  quotas,
}: {
  readonly quota: { readonly integration: string; readonly kind: string };
  readonly quotas: QuotaLookup;
}): JSX.Element | null {
  const formatted = formatLimitedQuota(quota, quotas);
  if (formatted === null) {
    return null;
  }
  return <StatusChip tone={formatted.tone} label={formatted.label} title={formatted.title} />;
}
