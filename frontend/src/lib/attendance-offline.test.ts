import { describe, expect, it } from 'vitest';
import { ApiError } from '../api';
import {
  createMemoryAttendanceStore,
  enqueuePendingAttendance,
  syncPendingAttendance,
  type PendingAttendance,
} from './attendance-offline';

const payload = {
  idempotencyKey: '11111111-1111-4111-8111-111111111111',
  type: 'CHECK_IN' as const,
  latitude: 13.0919,
  longitude: -86.0,
  accuracyMeters: 12,
  clientRecordedAt: '2026-12-19T12:00:00.000Z',
};

describe('attendance offline queue', () => {
  it('enqueues with isOfflineSync true and deduplicates by idempotencyKey', async () => {
    const store = createMemoryAttendanceStore();
    const first = await enqueuePendingAttendance(store, payload);
    const second = await enqueuePendingAttendance(store, payload);
    expect(first.payload.isOfflineSync).toBe(true);
    expect(first.clientRecordedAt).toBe(payload.clientRecordedAt);
    expect(second).toEqual(first);
    expect(await store.list()).toHaveLength(1);
  });

  it('removes synced punches and stops on 401 preserving the queue', async () => {
    const entries: PendingAttendance[] = [
      { idempotencyKey: 'a', payload: { ...payload, idempotencyKey: 'a' }, clientRecordedAt: payload.clientRecordedAt, createdAt: '2026-12-19T12:00:00.000Z' },
      { idempotencyKey: 'b', payload: { ...payload, idempotencyKey: 'b' }, clientRecordedAt: payload.clientRecordedAt, createdAt: '2026-12-19T12:00:01.000Z' },
    ];
    const store = createMemoryAttendanceStore(entries);
    let calls = 0;
    const result = await syncPendingAttendance(store, async () => {
      calls += 1;
      if (calls === 2) throw new ApiError(401, 'UNAUTHENTICATED');
    });
    expect(result).toEqual({ synced: 1, remaining: 1, authFailed: true });
  });

  it('keeps pending entries after network failure', async () => {
    const store = createMemoryAttendanceStore();
    await enqueuePendingAttendance(store, payload);
    const result = await syncPendingAttendance(store, async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(result).toEqual({ synced: 0, remaining: 1, authFailed: false });
  });
});
