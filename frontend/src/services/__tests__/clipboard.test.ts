import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyText } from '../clipboard';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('copyText', () => {
  it('copies and reports copied', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await expect(copyText('abc')).resolves.toBe('copied');
    expect(writeText).toHaveBeenCalledWith('abc');
  });

  it('reports unavailable when the clipboard API is missing', async () => {
    vi.stubGlobal('navigator', {});
    await expect(copyText('abc')).resolves.toBe('unavailable');
  });

  it('reports failed, logs, and does not throw when writing rejects', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new Error('denied')) } });
    await expect(copyText('abc')).resolves.toBe('failed');
    expect(error).toHaveBeenCalled();
  });
});
