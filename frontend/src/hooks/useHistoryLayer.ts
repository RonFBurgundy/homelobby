import { useEffect, useRef } from 'react';
import { pushLayer, releaseLayer } from '../navigation/layers';

/**
 * While `open`, the layer owns a history entry: Back calls `onClose` instead of leaving
 * the page. Closing through the UI (or unmounting) drops that entry again.
 */
export function useHistoryLayer(open: boolean, onClose: () => void): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const layer = pushLayer(() => onCloseRef.current());
    return () => {
      releaseLayer(layer);
    };
  }, [open]);
}
