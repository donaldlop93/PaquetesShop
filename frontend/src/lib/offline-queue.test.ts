import { describe, expect, it, vi } from 'vitest';
import { ApiError, type CompleteDeliveryStopInput, type DeliveryStop } from '../api';
import {
  createMemoryOfflineStore,
  enqueueOfflineDelivery,
  isOfflineMethodAllowed,
  makeProvisionalCode,
  syncOfflineDeliveries,
  type OfflineDeliveryEntry,
} from './offline-queue';

function payload(overrides: Partial<CompleteDeliveryStopInput> = {}): CompleteDeliveryStopInput {
  return {
    idempotencyKey: '11111111-1111-4111-8111-111111111111',
    outcome: 'DELIVERED',
    collectionMethod: 'CASH_NIO',
    collectedNio: '100.00',
    receivedByName: 'Maria Perez',
    latitude: 13.0919,
    longitude: -86.0,
    proofPhotoUrl: 'https://example.test/pod.jpg',
    clientRecordedAt: '2026-12-19T15:00:00.000Z',
    isOfflineSync: true,
    ...overrides,
  };
}

const baseInput = {
  stopId: 'stop-1',
  runId: 'run-1',
  trackingCode: 'PJ-AIR-00001',
  sequence: 1,
};

const fakeStop = {
  id: 'stop-1',
  outcome: 'DELIVERED',
  deliveryReceipt: { receiptNumber: 'REC-RUTA-202612-000001' },
} as unknown as DeliveryStop;

describe('offline queue', () => {
  it('allows only cash and prepaid/credit methods offline', () => {
    expect(isOfflineMethodAllowed('CASH_NIO')).toBe(true);
    expect(isOfflineMethodAllowed('CASH_USD')).toBe(true);
    expect(isOfflineMethodAllowed('PREPAID_OR_CREDIT')).toBe(true);
    expect(isOfflineMethodAllowed('TRANSFER_NIO')).toBe(false);
    expect(isOfflineMethodAllowed('CARD_POS')).toBe(false);
    expect(isOfflineMethodAllowed(undefined)).toBe(false);
  });

  it('generates a clearly temporary provisional code', () => {
    const code = makeProvisionalCode(new Date('2026-12-19T12:00:00.000Z'));
    expect(code).toMatch(/^TMP-\d+-[A-Z0-9]{4}$/);
  });

  it('rejects queueing a forbidden offline method', async () => {
    const store = createMemoryOfflineStore();
    await expect(
      enqueueOfflineDelivery(store, {
        ...baseInput,
        payload: payload({ collectionMethod: 'TRANSFER_NIO', collectedTransferNio: '100.00' }),
      }),
    ).rejects.toThrow('OFFLINE_METHOD_FORBIDDEN');
    expect(await store.list()).toHaveLength(0);
  });

  it('queues a pending entry with a provisional code and client timestamp', async () => {
    const store = createMemoryOfflineStore();
    const entry = await enqueueOfflineDelivery(store, { ...baseInput, payload: payload() });
    expect(entry.provisionalCode).toMatch(/^TMP-/);
    expect(entry.status).toBe('PENDING');
    expect(entry.clientRecordedAt).toBe('2026-12-19T15:00:00.000Z');
    expect(entry.payload.isOfflineSync).toBe(true);
    expect(await store.list()).toHaveLength(1);
  });

  it('does not duplicate an existing idempotency key', async () => {
    const store = createMemoryOfflineStore();
    const first = await enqueueOfflineDelivery(store, { ...baseInput, payload: payload() });
    const second = await enqueueOfflineDelivery(store, { ...baseInput, payload: payload() });
    expect(second.provisionalCode).toBe(first.provisionalCode);
    expect(await store.list()).toHaveLength(1);
  });

  it('marks synced entries with the official receipt instead of deleting them', async () => {
    const store = createMemoryOfflineStore();
    await enqueueOfflineDelivery(store, { ...baseInput, payload: payload() });
    const send = vi.fn(async (_entry: OfflineDeliveryEntry) => ({ stop: fakeStop }));
    const result = await syncOfflineDeliveries(store, send);
    expect(result).toEqual({ synced: 1, conflicts: 0, remaining: 0, authFailed: false });
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0].payload.isOfflineSync).toBe(true);
    const entries = await store.list();
    expect(entries).toHaveLength(1);
    expect(entries[0].status).toBe('SYNCED');
    expect(entries[0].officialReceiptNumber).toBe('REC-RUTA-202612-000001');
  });

  it('marks non-retryable validation failures as terminal conflicts without retrying', async () => {
    const store = createMemoryOfflineStore();
    await enqueueOfflineDelivery(store, { ...baseInput, payload: payload({ receivedByName: 'X' }) });
    const send = vi.fn(async () => {
      throw new ApiError(422, 'VALIDATION_ERROR');
    });
    const result = await syncOfflineDeliveries(store, send);
    expect(result).toEqual({ synced: 0, conflicts: 1, remaining: 1, authFailed: false });
    const entries = await store.list();
    expect(entries[0].status).toBe('CONFLICT');
    expect(entries[0].syncError).toBe('VALIDATION_ERROR');
    const secondSend = vi.fn(async () => ({ stop: fakeStop }));
    const second = await syncOfflineDeliveries(store, secondSend);
    expect(second.synced).toBe(0);
    expect(second.conflicts).toBe(1);
    expect(secondSend).not.toHaveBeenCalled();
  });

  it('keeps a sync conflict entry for admin review without retrying it as pending', async () => {
    const store = createMemoryOfflineStore();
    await enqueueOfflineDelivery(store, { ...baseInput, payload: payload() });
    const send = vi.fn(async () => {
      throw new ApiError(409, 'SYNC_CONFLICT');
    });
    const first = await syncOfflineDeliveries(store, send);
    expect(first).toEqual({ synced: 0, conflicts: 1, remaining: 1, authFailed: false });
    const entries = await store.list();
    expect(entries[0].status).toBe('CONFLICT');
    expect(entries[0].syncError).toBe('SYNC_CONFLICT');

    const secondSend = vi.fn(async () => ({ stop: fakeStop }));
    const second = await syncOfflineDeliveries(store, secondSend);
    expect(second.synced).toBe(0);
    expect(second.conflicts).toBe(1);
    expect(secondSend).not.toHaveBeenCalled();
  });

  it('keeps pending entries when the network fails', async () => {
    const store = createMemoryOfflineStore();
    await enqueueOfflineDelivery(store, { ...baseInput, payload: payload() });
    const result = await syncOfflineDeliveries(store, async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(result).toEqual({ synced: 0, conflicts: 0, remaining: 1, authFailed: false });
    const entries = await store.list();
    expect(entries[0].status).toBe('PENDING');
  });

  it('stops on 401 and preserves the queue intact', async () => {
    const store = createMemoryOfflineStore();
    await enqueueOfflineDelivery(store, { ...baseInput, payload: payload() });
    await enqueueOfflineDelivery(store, {
      ...baseInput,
      stopId: 'stop-2',
      sequence: 2,
      payload: payload({ idempotencyKey: '22222222-2222-4222-8222-222222222222' }),
    });
    const send = vi.fn(async () => {
      throw new ApiError(401, 'UNAUTHENTICATED');
    });
    const result = await syncOfflineDeliveries(store, send);
    expect(result.authFailed).toBe(true);
    expect(result.remaining).toBe(2);
    expect(send).toHaveBeenCalledOnce();
    expect((await store.list()).every((entry: OfflineDeliveryEntry) => entry.status === 'PENDING')).toBe(true);
  });
});
