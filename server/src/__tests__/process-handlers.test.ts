import { describe, expect, it, vi } from 'vitest';
import { createProcessErrorHandlers } from '../processHandlers.js';

describe('process error handlers', () => {
  it('logs an unhandled rejection with name and message only and keeps running', () => {
    const error = vi.fn();
    const exit = vi.fn();
    const handlers = createProcessErrorHandlers({ error }, exit);
    const err = Object.assign(new TypeError('boom'), { token: 'secret-token' });
    handlers.onUnhandledRejection(err);
    expect(error).toHaveBeenCalledWith({ errName: 'TypeError', errMessage: 'boom' }, expect.any(String));
    expect(JSON.stringify(error.mock.calls)).not.toContain('secret-token');
    expect(exit).not.toHaveBeenCalled();
  });

  it('logs an uncaught exception then exits non-zero', () => {
    const error = vi.fn();
    const exit = vi.fn();
    const handlers = createProcessErrorHandlers({ error }, exit);
    handlers.onUncaughtException(new Error('fatal'));
    expect(error).toHaveBeenCalledWith({ errName: 'Error', errMessage: 'fatal' }, expect.any(String));
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('describes a non-Error rejection without throwing', () => {
    const error = vi.fn();
    createProcessErrorHandlers({ error }, vi.fn()).onUnhandledRejection({ password: 'x' });
    expect(error).toHaveBeenCalledWith({ errName: 'NonError', errMessage: 'Non-error value thrown' }, expect.any(String));
  });
});
