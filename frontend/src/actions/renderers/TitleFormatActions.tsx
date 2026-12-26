import { useResolvedTitleActions } from '../TitleActionsProvider';
import type { TitleActionTarget } from '../types';
import { ActionControl } from './actionHelpers';

export interface TitleFormatActionsProps {
  readonly target: TitleActionTarget;
  readonly csrfToken?: string | null;
}

/**
 * Shared renderer for `modal-formats` actions inside `LibraryFormatsPanel` rows.
 */
export function TitleFormatActions({
  target,
  csrfToken,
}: TitleFormatActionsProps): JSX.Element | null {
  const overrides = csrfToken !== undefined ? { csrfToken } : undefined;
  const { items, context } = useResolvedTitleActions(target, 'modal-formats', overrides);

  if (items.length === 0) {
    return null;
  }

  return (
    <>
      {items.map((item) => (
        <ActionControl key={item.id} item={item} ctx={context} showLabelAlways />
      ))}
    </>
  );
}
