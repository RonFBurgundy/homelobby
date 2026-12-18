import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '@homelobby/shared';
import { createAccountLinking } from '../services/accountLinking.js';
import type { AccountLinker, AccountLinkResult } from '../providers/types.js';

const user: AuthUser = {
  id: 5,
  plexUserId: '555',
  username: 'alice',
  email: null,
  thumb: null,
  role: 'user',
} as AuthUser;

function logger() {
  return { warn: vi.fn(), info: vi.fn() };
}

function linker(
  service: string,
  impl: () => Promise<AccountLinkResult>,
): AccountLinker & { calls: () => number } {
  const fn = vi.fn(impl);
  return { service, ensureAccount: fn, calls: () => fn.mock.calls.length };
}

describe('createAccountLinking', () => {
  it('does not re-run a linked linker within 30 minutes unless forced', async () => {
    let t = 1_000;
    const l = linker('seerr', async () => ({ service: 'seerr', status: 'linked' }));
    const svc = createAccountLinking({ linkers: [l], logger: logger(), now: () => t });

    await svc.ensureAll(user);
    t += 29 * 60 * 1000;
    await svc.ensureAll(user);
    expect(l.calls()).toBe(1);

    await svc.ensureAll(user, { force: true });
    expect(l.calls()).toBe(2);

    t += 31 * 60 * 1000;
    await svc.ensureAll(user);
    expect(l.calls()).toBe(3);
  });

  it('retries a failed linker after 5 minutes but not before', async () => {
    let t = 0;
    const log = logger();
    const l = linker('seerr', async () => ({ service: 'seerr', status: 'failed', detail: 'boom' }));
    const svc = createAccountLinking({ linkers: [l], logger: log, now: () => t });

    await svc.ensureAll(user);
    t += 4 * 60 * 1000;
    await svc.ensureAll(user);
    expect(l.calls()).toBe(1);
    t += 2 * 60 * 1000;
    await svc.ensureAll(user);
    expect(l.calls()).toBe(2);
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ service: 'seerr', userId: 5, detail: 'boom' }),
      expect.any(String),
    );
  });

  it('logs info when an account is created', async () => {
    const log = logger();
    const l = linker('seerr', async () => ({ service: 'seerr', status: 'created' }));
    await createAccountLinking({ linkers: [l], logger: log }).ensureAll(user);
    expect(log.info).toHaveBeenCalledTimes(1);
  });

  it('turns a hung linker into failed(timed out)', async () => {
    const l = linker('seerr', () => new Promise<AccountLinkResult>(() => undefined));
    const svc = createAccountLinking({ linkers: [l], logger: logger(), timeoutMs: 20 });
    const results = await svc.ensureAll(user);
    expect(results).toEqual([{ service: 'seerr', status: 'failed', detail: 'timed out' }]);
  });

  it('coalesces concurrent calls for the same user', async () => {
    let release: (r: AccountLinkResult) => void = () => undefined;
    const l = linker(
      'seerr',
      () =>
        new Promise<AccountLinkResult>((resolve) => {
          release = resolve;
        }),
    );
    const svc = createAccountLinking({ linkers: [l], logger: logger() });
    const a = svc.ensureAll(user);
    const b = svc.ensureAll(user);
    release({ service: 'seerr', status: 'linked' });
    const [ra, rb] = await Promise.all([a, b]);
    expect(l.calls()).toBe(1);
    expect(ra).toEqual(rb);
  });

  it('converts a throwing linker to failed without affecting others', async () => {
    const bad = linker('bad', async () => {
      throw new Error('kaput');
    });
    const good = linker('good', async () => ({ service: 'good', status: 'linked' }));
    const svc = createAccountLinking({ linkers: [bad, good], logger: logger() });
    const results = await svc.ensureAll(user);
    expect(results).toEqual([
      { service: 'bad', status: 'failed', detail: 'kaput' },
      { service: 'good', status: 'linked' },
    ]);
    expect(svc.lastResults(user.id)).toHaveLength(2);
    expect(svc.lastResults(999)).toBeNull();
  });
});
