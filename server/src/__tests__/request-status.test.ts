import { describe, expect, it } from 'vitest';
import {
  REQUEST_STATUS_LABELS,
  RequestStatusSchema,
  aggregateRequestStatus,
  createDefaultRequestStatusRegistry,
  createRequestStatusRegistry,
  isOpenRequestStatus,
  type RequestStatus,
} from '@homelobby/shared';

describe('default request status registry', () => {
  const registry = createDefaultRequestStatusRegistry();

  it.each<[string, string, RequestStatus]>([
    ['available', 'approved', 'available'],
    ['unknown', 'completed', 'available'],
    ['partially_available', 'approved', 'partially_available'],
    ['unknown', 'declined', 'declined'],
    ['unknown', 'failed', 'failed'],
    ['unknown', 'approved', 'processing'],
    ['processing', 'pending', 'processing'],
    ['pending', 'pending', 'pending'],
    ['unknown', 'pending', 'pending'],
  ])('seerr mediaStatus=%s status=%s -> %s', (mediaStatus, status, expected) => {
    expect(registry.map('seerr', { status, mediaStatus })).toBe(expected);
  });

  it.each<[string, RequestStatus]>([
    ['available', 'available'],
    ['Completed', 'available'],
    ['downloaded', 'available'],
    ['imported', 'available'],
    ['fulfilled', 'available'],
    ['downloading', 'downloading'],
    ['processing', 'processing'],
    ['approved', 'processing'],
    ['queued', 'processing'],
    ['searching', 'processing'],
    ['grabbing', 'processing'],
    ['monitored', 'processing'],
    ['failed', 'failed'],
    ['ERROR', 'failed'],
    ['declined', 'declined'],
    ['rejected', 'declined'],
    ['denied', 'declined'],
    ['cancelled', 'declined'],
    ['canceled', 'declined'],
    ['pending', 'pending'],
    ['  weird ', 'pending'],
  ])('trackseerr %s -> %s', (raw, expected) => {
    expect(registry.map('trackseerr', raw)).toBe(expected);
  });

  it.each<[string, RequestStatus]>([
    ['available', 'available'],
    ['approved', 'processing'],
    ['rejected', 'declined'],
    ['pending', 'pending'],
  ])('books %s -> %s', (raw, expected) => {
    expect(registry.map('books', raw)).toBe(expected);
  });

  it('throws on an unknown integration', () => {
    expect(() => registry.map('nope', 'x')).toThrow(/nope/);
  });
});

describe('aggregateRequestStatus', () => {
  it.each<[RequestStatus[], RequestStatus]>([
    [[], 'pending'],
    [['available', 'available'], 'available'],
    [['available', 'downloading', 'pending'], 'downloading'],
    [['pending', 'processing'], 'processing'],
    [['available', 'pending'], 'partially_available'],
    [['partially_available', 'pending'], 'partially_available'],
    [['declined', 'failed'], 'declined'],
    [['failed', 'failed'], 'failed'],
    [['declined', 'pending'], 'pending'],
  ])('%j -> %s', (input, expected) => {
    expect(aggregateRequestStatus(input)).toBe(expected);
  });
});

describe('request status vocabulary', () => {
  it('labels every status and flags open ones', () => {
    for (const s of RequestStatusSchema.options) {
      expect(REQUEST_STATUS_LABELS[s].length).toBeGreaterThan(0);
    }
    expect(REQUEST_STATUS_LABELS.partially_available).toBe('Partially available');
    expect(isOpenRequestStatus('partially_available')).toBe(true);
    expect(isOpenRequestStatus('downloading')).toBe(true);
    expect(isOpenRequestStatus('available')).toBe(false);
    expect(isOpenRequestStatus('failed')).toBe(false);
    expect(isOpenRequestStatus('declined')).toBe(false);
  });
});

describe('registry registration', () => {
  it('rejects duplicates and bad slugs', () => {
    const registry = createRequestStatusRegistry();
    registry.register({ integration: 'fakeflix', toStatus: (): RequestStatus => 'pending' });
    expect(() =>
      registry.register({ integration: 'fakeflix', toStatus: (): RequestStatus => 'pending' }),
    ).toThrow(/already registered/);
    expect(() =>
      registry.register({ integration: 'Bad Slug', toStatus: (): RequestStatus => 'pending' }),
    ).toThrow(/Invalid/);
  });

  it('maps a fake second integration with no core edits', () => {
    const registry = createDefaultRequestStatusRegistry();
    registry.register<{ state: 'queued' | 'done' | 'gone' }>({
      integration: 'fakeflix',
      toStatus: ({ state }) => (state === 'done' ? 'available' : state === 'gone' ? 'failed' : 'downloading'),
    });
    const statuses = [
      registry.map('fakeflix', { state: 'done' }),
      registry.map('fakeflix', { state: 'queued' }),
    ];
    expect(statuses).toEqual(['available', 'downloading']);
    expect(aggregateRequestStatus(statuses)).toBe('downloading');
  });
});
