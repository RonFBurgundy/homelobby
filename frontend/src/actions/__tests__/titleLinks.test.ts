import { describe, expect, it, vi } from 'vitest';
import type { ResolvedTitleLink, TitleLinkTarget } from '@homelobby/shared';
import { createTitleLinkResolver, titleLinkKey, type FrameScheduler } from '../titleLinks';

function manualScheduler(): { readonly schedule: FrameScheduler; readonly flush: () => void; pending: () => number } {
  const queue: Array<() => void> = [];
  return {
    schedule: (run) => {
      queue.push(run);
      return () => {
        const idx = queue.indexOf(run);
        if (idx !== -1) queue.splice(idx, 1);
      };
    },
    flush: () => {
      for (const run of queue.splice(0)) run();
    },
    pending: () => queue.length,
  };
}

const t = (id: string): TitleLinkTarget => ({ integration: 'seerr', kind: 'movie', id });

function linkFor(target: TitleLinkTarget, url: string | null): ResolvedTitleLink {
  return { ...target, url, label: url === null ? null : 'Open in Seerr' };
}

describe('createTitleLinkResolver', () => {
  it('sends 3 targets requested in one frame as one request and serves the answers from cache', async () => {
    const frame = manualScheduler();
    const onChange = vi.fn();
    const fetcher = vi.fn(async (targets: readonly TitleLinkTarget[]) =>
      targets.map((target) => linkFor(target, target.id === '2' ? null : `https://seerr.example/movie/${target.id}`)),
    );
    const resolver = createTitleLinkResolver({ fetcher, onChange, schedule: frame.schedule });

    expect(resolver.get(t('1'))).toBeNull();
    expect(resolver.get(t('2'))).toBeNull();
    expect(resolver.get(t('3'))).toBeNull();
    expect(resolver.get(t('1'))).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
    expect(frame.pending()).toBe(1);

    frame.flush();
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]?.[0]).toEqual([t('1'), t('2'), t('3')]);
    expect(resolver.get(t('1'))?.url).toBe('https://seerr.example/movie/1');
    expect(resolver.get(t('2'))?.url).toBeNull();
    expect(resolver.get(t('3'))?.label).toBe('Open in Seerr');

    // Memoised for the session: asking again schedules and sends nothing.
    expect(frame.pending()).toBe(0);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('splits more than 100 targets into chunks of at most 100', async () => {
    const frame = manualScheduler();
    const fetcher = vi.fn(async (targets: readonly TitleLinkTarget[]) =>
      targets.map((target) => linkFor(target, null)),
    );
    const onChange = vi.fn();
    const resolver = createTitleLinkResolver({ fetcher, onChange, schedule: frame.schedule });
    for (let i = 1; i <= 230; i += 1) resolver.get(t(String(i)));
    frame.flush();
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(3));
    expect(fetcher.mock.calls.map((call) => call[0].length).sort((a, b) => b - a)).toEqual([100, 100, 30]);
  });

  it('remembers a failed batch as "no link", reports the error, and does not retry', async () => {
    const frame = manualScheduler();
    const boom = new Error('offline');
    const fetcher = vi.fn(async () => {
      throw boom;
    });
    const onError = vi.fn();
    const resolver = createTitleLinkResolver({
      fetcher,
      onChange: vi.fn(),
      onError,
      schedule: frame.schedule,
    });
    resolver.get(t('9'));
    frame.flush();
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(boom));
    expect(resolver.get(t('9'))).toBeNull();
    expect(frame.pending()).toBe(0);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('ignores targets the endpoint could never take and stops after dispose', () => {
    const frame = manualScheduler();
    const fetcher = vi.fn(async () => []);
    const resolver = createTitleLinkResolver({ fetcher, onChange: vi.fn(), schedule: frame.schedule });
    expect(resolver.get({ integration: 'seerr', kind: 'movie', id: '' })).toBeNull();
    expect(resolver.get({ integration: 'x'.repeat(41), kind: 'movie', id: '1' })).toBeNull();
    expect(frame.pending()).toBe(0);
    resolver.get(t('1'));
    resolver.dispose();
    frame.flush();
    expect(fetcher).not.toHaveBeenCalled();
    expect(titleLinkKey(t('1'))).toContain('seerr');
  });
});
