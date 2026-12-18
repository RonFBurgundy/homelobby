export type CopyOutcome = 'copied' | 'unavailable' | 'failed';

/** Copies text to the clipboard. Never throws; failures are logged. */
export async function copyText(text: string): Promise<CopyOutcome> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) {
    return 'unavailable';
  }
  try {
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch (err: unknown) {
    console.error('Unable to copy to the clipboard', err);
    return 'failed';
  }
}
