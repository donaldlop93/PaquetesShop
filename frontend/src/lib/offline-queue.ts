import { ApiError, type CompleteDeliveryStopInput, type DeliveryStop } from '../api';

export type OfflineQueueStatus = 'PENDING' | 'CONFLICT' | 'SYNCED';

export interface OfflineDeliveryEntry {
  idempotencyKey: string;
  stopId: string;
  runId: string;
  trackingCode: string;
  sequence: number;
  provisionalCode: string;
  payload: CompleteDeliveryStopInput;
  clientRecordedAt: string;
  createdAt: string;
  status: OfflineQueueStatus;
  officialReceiptNumber?: string;
  syncError?: string;
}

export interface OfflineQueueStore {
  put(entry: OfflineDeliveryEntry): Promise<void>;
  list(): Promise<OfflineDeliveryEntry[]>;
  remove(idempotencyKey: string): Promise<void>;
}

export interface SyncResult {
  synced: number;
  conflicts: number;
  remaining: number;
  authFailed: boolean;
}

const DB_NAME = 'paquetes-offline';
const STORE_NAME = 'delivery-completions';
const ALLOWED_OFFLINE_METHODS = new Set(['CASH_NIO', 'CASH_USD', 'PREPAID_OR_CREDIT']);

export function isOfflineMethodAllowed(method: string | undefined): boolean {
  return method !== undefined && ALLOWED_OFFLINE_METHODS.has(method);
}

export function makeProvisionalCode(now: Date = new Date()): string {
  const random = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0');
  return `TMP-${now.getTime()}-${random}`;
}

export function createMemoryOfflineStore(initial: OfflineDeliveryEntry[] = []): OfflineQueueStore {
  const entries = new Map<string, OfflineDeliveryEntry>();
  for (const entry of initial) entries.set(entry.idempotencyKey, { ...entry });
  return {
    async put(entry) {
      entries.set(entry.idempotencyKey, { ...entry });
    },
    async list() {
      return [...entries.values()].map((entry) => ({ ...entry, payload: { ...entry.payload } }))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },
    async remove(idempotencyKey) {
      entries.delete(idempotencyKey);
    },
  };
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

async function openOfflineDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    throw new Error('INDEXEDDB_UNAVAILABLE');
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'idempotencyKey' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
  });
}

function transactionToPromise(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('INDEXEDDB_TX_ABORTED'));
    tx.onerror = () => reject(tx.error ?? new Error('INDEXEDDB_TX_FAILED'));
  });
}

export function createIndexedDbOfflineStore(): OfflineQueueStore {
  return {
    async put(entry) {
      const db = await openOfflineDb();
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const committed = transactionToPromise(tx);
        await requestToPromise(tx.objectStore(STORE_NAME).put(entry));
        await committed;
      } finally {
        db.close();
      }
    },
    async list() {
      const db = await openOfflineDb();
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const entries = await requestToPromise(tx.objectStore(STORE_NAME).getAll() as IDBRequest<OfflineDeliveryEntry[]>);
        return entries.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      } finally {
        db.close();
      }
    },
    async remove(idempotencyKey) {
      const db = await openOfflineDb();
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const committed = transactionToPromise(tx);
        await requestToPromise(tx.objectStore(STORE_NAME).delete(idempotencyKey));
        await committed;
      } finally {
        db.close();
      }
    },
  };
}

export async function enqueueOfflineDelivery(
  store: OfflineQueueStore,
  input: {
    stopId: string;
    runId: string;
    trackingCode: string;
    sequence: number;
    payload: CompleteDeliveryStopInput;
  },
  now: Date = new Date(),
): Promise<OfflineDeliveryEntry> {
  const { payload } = input;
  if (payload.outcome === 'DELIVERED' && !isOfflineMethodAllowed(payload.collectionMethod)) {
    throw new Error('OFFLINE_METHOD_FORBIDDEN');
  }
  const existing = (await store.list()).find((entry) => entry.idempotencyKey === payload.idempotencyKey);
  if (existing) return existing;

  const clientRecordedAt = payload.clientRecordedAt ?? now.toISOString();
  const entry: OfflineDeliveryEntry = {
    idempotencyKey: payload.idempotencyKey,
    stopId: input.stopId,
    runId: input.runId,
    trackingCode: input.trackingCode,
    sequence: input.sequence,
    provisionalCode: makeProvisionalCode(now),
    payload: { ...payload, clientRecordedAt, isOfflineSync: true },
    clientRecordedAt,
    createdAt: now.toISOString(),
    status: 'PENDING',
  };
  await store.put(entry);
  return entry;
}

export async function syncOfflineDeliveries(
  store: OfflineQueueStore,
  send: (entry: OfflineDeliveryEntry) => Promise<{ stop: DeliveryStop }>,
): Promise<SyncResult> {
  const entries = await store.list();
  let synced = 0;
  let conflicts = entries.filter((entry) => entry.status === 'CONFLICT').length;
  let authFailed = false;

  for (const entry of entries) {
    if (entry.status !== 'PENDING') continue;
    try {
      const result = await send(entry);
      await store.put({
        ...entry,
        status: 'SYNCED',
        officialReceiptNumber: result.stop.deliveryReceipt?.receiptNumber,
        syncError: undefined,
      });
      synced += 1;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        authFailed = true;
        break;
      }
      if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 408 && err.status !== 429) {
        await store.put({ ...entry, status: 'CONFLICT', syncError: err.code });
        conflicts += 1;
        continue;
      }
      // Network or transient server failure: keep entry PENDING for the next sync attempt.
    }
  }

  const remainingEntries = (await store.list()).filter((entry) => entry.status !== 'SYNCED');
  return {
    synced,
    conflicts,
    remaining: remainingEntries.length,
    authFailed,
  };
}
