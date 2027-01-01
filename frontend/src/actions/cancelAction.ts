import { XCircle } from 'lucide-react';
import { CANCEL_RECORD_ONLY_NOTE } from './cancelMessages';
import { actionToMenuItem } from './renderers/actionHelpers';
import type { TitleActionContext, TitleActionItem, TitleActionSurface } from './types';

/** A cancel a window may offer. Callers build one only when the server says the viewer can cancel. */
export interface CancelControl {
  /** Unique within one window, so two cancellable requests never collide in a menu. */
  readonly key: string;
  readonly label: string;
  readonly ariaLabel?: string;
  readonly recordOnly: boolean;
  readonly busy: boolean;
  readonly onRun: () => void | Promise<void>;
}

export function cancelRequestAction(
  control: CancelControl,
  surfaces: readonly TitleActionSurface[] = ['window'],
): TitleActionItem {
  return {
    id: 'cancel-request',
    menuKey: control.key,
    label: control.label,
    ariaLabel: control.ariaLabel ?? control.label,
    icon: XCircle,
    variant: 'danger',
    confirm: true,
    ...(control.recordOnly ? { description: CANCEL_RECORD_ONLY_NOTE } : {}),
    busy: control.busy,
    availability: { state: 'enabled' },
    surfaces,
    group: 'request',
    priority: 50,
    onRun: control.onRun,
  };
}

/**
 * Adds window cancel controls to resolved actions. A split button drops a disabled ("Requested") key as
 * soon as anything else is enabled, so cancel goes into that key's menu to keep its label on screen.
 */
export function withCancelActions(
  items: readonly TitleActionItem[],
  controls: readonly CancelControl[] | undefined,
  ctx: Pick<TitleActionContext, 'toast'>,
): readonly TitleActionItem[] {
  if (controls === undefined || controls.length === 0) {
    return items;
  }
  const cancels = controls.map((control) => cancelRequestAction(control));
  const anchor = items.find(
    (item) =>
      (item.id === 'request' || item.id === 'request-missing-format') &&
      item.surfaces.includes('window') &&
      item.availability.state === 'disabled',
  );
  if (anchor === undefined) {
    return [...items, ...cancels];
  }
  const menuItems = [
    ...(anchor.menuItems ?? []),
    ...cancels.map((cancel) => actionToMenuItem(cancel, ctx)),
  ];
  return items.map((item) => (item === anchor ? { ...item, menuItems } : item));
}
