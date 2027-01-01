import { memo, useLayoutEffect } from 'react';
import type {
  SavedRowSource,
  SavedRowSourceArgs,
  SavedRowSourceResult,
} from './savedRowSources';

interface SavedRowSourceSlotProps {
  readonly source: SavedRowSource;
  readonly args: SavedRowSourceArgs;
  readonly onResult: (sourceId: string, result: SavedRowSourceResult) => void;
}

/**
 * Runs one source's hook and hands the result up, so the page's own hook count never varies.
 * Memoized: the page re-rendering with a result must not run the hook again.
 */
export const SavedRowSourceSlot = memo(function SavedRowSourceSlot({
  source,
  args,
  onResult,
}: SavedRowSourceSlotProps): null {
  const { rows, loading, error } = source.useRows(args);
  useLayoutEffect(() => {
    onResult(source.id, { rows, loading, error });
  }, [source.id, rows, loading, error, onResult]);
  return null;
});
