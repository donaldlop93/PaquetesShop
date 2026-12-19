import { ApiError, type AttendanceInput } from '../api';

export interface PendingAttendance {
  idempotencyKey: string;
  payload: AttendanceInput;
  clientRecordedAt: string;
  createdAt: string;
}

export interface AttendanceOfflineStore {
  put(entry: PendingAttendance): Promise<void>;
  list(): Promise<PendingAttendance[]>;
  remove(idempotencyKey: string): Promise<void>;
}

export interface AttendanceSyncResult {
  synced: number;
  remaining: number;
  authFailed: boolean;
}

const DB_NAME = 'paquetes-attendance-offline';
const STORE_NAME = 'attendance-punches';

export function createMemoryAttendanceStore(initial: PendingAttendance[] = []): AttendanceOfflineStore {
  const entries = new Map<string, PendingAttendance>();
  for (const entry of initial) entries.set(entry.idempotencyKey, { ...entry, payload: { ...entry.payload } });
  return {
    async put(entry) {
      entries.set(entry.idempotencyKey, { ...entry, payload: { ...entry.payload } });
    },
    async list() {
      return [...entries.values()]
        .map((entry) => ({ ...entry, payload: { ...entry.payload } }))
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

async function openAttendanceDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') throw new Error('INDEXEDDB_UNAVAILABLE');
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

export function createIndexedDbAttendanceStore(): AttendanceOfflineStore {
  return {
    async put(entry) {
      const db = await openAttendanceDb();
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
      const db = await openAttendanceDb();
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const entries = await requestToPromise(tx.objectStore(STORE_NAME).getAll() as IDBRequest<PendingAttendance[]>);
        return entries.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      } finally {
        db.close();
      }
    },
    async remove(idempotencyKey) {
      const db = await openAttendanceDb();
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

export async function enqueuePendingAttendance(
  store: AttendanceOfflineStore,
  payload: AttendanceInput,
  now: Date = new Date(),
): Promise<PendingAttendance> {
  const existing = (await store.list()).find((entry) => entry.idempotencyKey === payload.idempotencyKey);
  if (existing) return existing;
  const clientRecordedAt = payload.clientRecordedAt ?? now.toISOString();
  const entry: PendingAttendance = {
    idempotencyKey: payload.idempotencyKey,
    payload: { ...payload, clientRecordedAt, isOfflineSync: true },
    clientRecordedAt,
    createdAt: now.toISOString(),
  };
  await store.put(entry);
  return entry;
}

export async function syncPendingAttendance(
  store: AttendanceOfflineStore,
  send: (payload: AttendanceInput) => Promise<unknown>,
): Promise<AttendanceSyncResult> {
  const entries = await store.list();
  let synced = 0;
  let authFailed = false;
  for (const entry of entries) {
    try {
      await send(entry.payload);
      await store.remove(entry.idempotencyKey);
      synced += 1;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        authFailed = true;
        break;
      }
      // Network or transient failure: keep pending for the next sync attempt.
    }
  }
  const remaining = (await store.list()).length;
  return { synced, remaining, authFailed };
}
