import { describe, expect, it } from 'vitest';
import { RequestStatusSchema, type RequestStatus } from '@homelobby/shared';
import { decideCancel } from '../cancelPolicy.js';

const ALL_STATUSES: readonly RequestStatus[] = RequestStatusSchema.options;
const POST_PENDING_PRE_AVAILABLE = new Set<RequestStatus>([
  'processing',
  'downloading',
  'declined',
  'failed',
]);

describe('decideCancel matrix', () => {
  const cases: Array<{
    readonly isAdmin: boolean;
    readonly isOwner: boolean;
    readonly status: RequestStatus;
    readonly backendCanStop: boolean;
    readonly expectedCanCancel: boolean;
    readonly expectedRemovesRecordOnly: boolean;
  }> = [];

  for (const status of ALL_STATUSES) {
    for (const isAdmin of [false, true]) {
      for (const isOwner of [false, true]) {
        for (const backendCanStop of [false, true]) {
          let expectedCanCancel = false;
          let expectedRemovesRecordOnly = false;

          if (status === 'pending') {
            expectedCanCancel = isAdmin || isOwner;
            expectedRemovesRecordOnly = false;
          } else if (POST_PENDING_PRE_AVAILABLE.has(status)) {
            expectedCanCancel = isAdmin && backendCanStop;
            expectedRemovesRecordOnly = expectedCanCancel;
          } else {
            // available and partially_available are never cancellable
            expectedCanCancel = false;
            expectedRemovesRecordOnly = false;
          }

          cases.push({
            isAdmin,
            isOwner,
            status,
            backendCanStop,
            expectedCanCancel,
            expectedRemovesRecordOnly,
          });
        }
      }
    }
  }

  it('covers all 56 combinations of role x ownership x status x backendCanStop', () => {
    expect(cases).toHaveLength(ALL_STATUSES.length * 2 * 2 * 2);
    for (const c of cases) {
      const actual = decideCancel({
        isAdmin: c.isAdmin,
        isOwner: c.isOwner,
        status: c.status,
        backendCanStop: c.backendCanStop,
      });
      expect(
        actual,
        `isAdmin=${c.isAdmin} isOwner=${c.isOwner} status=${c.status} backendCanStop=${c.backendCanStop}`,
      ).toEqual({
        canCancel: c.expectedCanCancel,
        cancelRemovesRecordOnly: c.expectedRemovesRecordOnly,
      });
    }
  });

  it('never sets cancelRemovesRecordOnly when canCancel is false', () => {
    for (const c of cases) {
      const decision = decideCancel(c);
      if (!decision.canCancel) {
        expect(decision.cancelRemovesRecordOnly).toBe(false);
      }
    }
  });
});
