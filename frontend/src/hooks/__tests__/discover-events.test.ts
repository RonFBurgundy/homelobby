import { describe, expect, it, vi } from 'vitest';
import type { DiscoverItemEvent } from '@homelobby/shared';
import {
  createDiscoverEventReporter,
  notifyItemRequested,
  registerRequestedListener,
  runThenNotifyRequested,
} from '../useDiscoverEvents';

function setup(): { posted: DiscoverItemEvent[]; reporter: ReturnType<typeof createDiscoverEventReporter> } {
  const posted: DiscoverItemEvent[] = [];
  return { posted, reporter: createDiscoverEventReporter((e) => posted.push(e), 'src1') };
}

describe('discover event reporter', () => {
  it('sends shown once per artist per row per session, case-insensitively', () => {
    const { posted, reporter } = setup();
    reporter.report('gems', 'Beck', 'shown');
    reporter.report('gems', ' beck ', 'shown');
    reporter.report('gems', 'Beck', 'shown');
    reporter.report('for-you', 'Beck', 'shown');
    expect(posted).toEqual([
      { source: 'src1', row: 'gems', artist: 'Beck', event: 'shown' },
      { source: 'src1', row: 'for-you', artist: 'Beck', event: 'shown' },
    ]);
  });

  it('routes every event through the single events call with the row key, gems included', () => {
    const { posted, reporter } = setup();
    reporter.report('gems', 'Beck', 'opened');
    reporter.report('gems', 'Beck', 'more');
    reporter.report('gems', 'Beck', 'hidden');
    expect(posted.map((e) => [e.row, e.event])).toEqual([
      ['gems', 'opened'],
      ['gems', 'more'],
      ['gems', 'hidden'],
    ]);
    expect(posted.every((e) => e.source === 'src1')).toBe(true);
  });

  it('ignores blank artists and rows', () => {
    const { posted, reporter } = setup();
    reporter.report('gems', '  ', 'shown');
    reporter.report('', 'Beck', 'shown');
    expect(posted).toEqual([]);
  });

  it('attributes requested to the row the artist was opened from, and ignores artists never opened', () => {
    const { posted, reporter } = setup();
    reporter.reportRequested('Beck');
    expect(posted).toEqual([]);
    reporter.report('gems', 'Beck', 'opened');
    reporter.reportRequested('BECK');
    expect(posted.at(-1)).toEqual({ source: 'src1', row: 'gems', artist: 'BECK', event: 'requested' });
  });
});

describe('requested notification', () => {
  it('notifies listeners after a successful request', async () => {
    const listener = vi.fn();
    const off = registerRequestedListener(listener);
    const result = await runThenNotifyRequested(async () => 42, 'Beck');
    off();
    expect(result).toBe(42);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith('Beck');
  });

  it('sends nothing when the request fails or is cancelled', async () => {
    const listener = vi.fn();
    const off = registerRequestedListener(listener);
    await expect(
      runThenNotifyRequested(async () => {
        throw new Error('cancelled');
      }, 'Beck'),
    ).rejects.toThrow('cancelled');
    off();
    expect(listener).not.toHaveBeenCalled();
  });

  it('stops notifying a listener once it unsubscribed', () => {
    const listener = vi.fn();
    registerRequestedListener(listener)();
    notifyItemRequested('Beck');
    expect(listener).not.toHaveBeenCalled();
  });
});
