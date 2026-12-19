# Offline IndexedDB y comprobante provisional — Plan de implementación

> **Para agentes:** REQUIRED SUB-SKILL: usar `test-driven-development` en cada tarea.

**Goal:** Guardar resultados de parada sin conexión en IndexedDB, mostrar comprobante provisional “PENDIENTE DE SINCRONIZAR”, sincronizar de forma idempotente al volver la señal y bloquear la liquidación de la ruta mientras existan pendientes.

**Architecture:** La lógica de cola vive en un módulo puro con un adaptador de almacenamiento (`OfflineQueueStore`). En navegador se implementa con IndexedDB; en tests con un adaptador en memoria. `DeliveriesView` encola cuando no hay conexión o el usuario marca modo offline, sincroniza al recuperar conexión y conserva conflictos (`SYNC_CONFLICT`) para revisión.

**Tech Stack:** React 19, Vite 8, TypeScript 5.9, Vitest 3, IndexedDB nativo.

**Spec:** `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` §3.15.

## Global Constraints

- Offline solo `CASH_NIO`, `CASH_USD`, `PREPAID_OR_CREDIT`; `TRANSFER_NIO` y tarjeta bloqueados.
- Comprobante provisional con identificador temporal y leyenda visible `PENDIENTE DE SINCRONIZAR`; nunca usa `REC-RUTA-...` ni token público.
- Cada entrada tiene `idempotencyKey` UUID y `clientRecordedAt`; al sincronizar se envía `isOfflineSync: true`.
- Un reintento devuelve el mismo resultado; nunca duplica cobro.
- Conflicto `SYNC_CONFLICT` no sobrescribe: conserva evidencia local y alerta para `ADMIN`.
- La ruta no se liquida mientras haya pendientes locales.

---

### Task 1: Cola offline tipada

**Files:**
- Create: `frontend/src/lib/offline-queue.ts`
- Test: `frontend/src/lib/offline-queue.test.ts`

**Interfaces:**
- `OfflineDeliveryEntry { idempotencyKey, stopId, runId, trackingCode, sequence, provisionalCode, payload: CompleteDeliveryStopInput, clientRecordedAt, createdAt, status: 'PENDING'|'CONFLICT'|'SYNCED', officialReceiptNumber?: string, syncError?: string }`
- `OfflineQueueStore { put(entry): Promise<void>; list(): Promise<OfflineDeliveryEntry[]>; remove(key): Promise<void> }`
- `createIndexedDbOfflineStore(): OfflineQueueStore` (db `paquetes-offline`, store `delivery-completions`, keyPath `idempotencyKey`)
- `createMemoryOfflineStore(initial?)`
- `makeProvisionalCode(now = new Date())` → `TMP-<epoch>-<random4>`
- `isOfflineMethodAllowed(method)` → true solo para `CASH_NIO`, `CASH_USD`, `PREPAID_OR_CREDIT`
- `enqueueOfflineDelivery(store, input: { stopId, runId, trackingCode, sequence, payload })`
- `syncOfflineDeliveries(store, send: (entry) => Promise<{ stop: DeliveryStop }>)` → `{ synced, conflicts, remaining, authFailed? }`; marca/elimina `SYNCED`, deja `CONFLICT` en store, actualiza `PENDING` si sigue offline.

- [ ] Test primero en memoria: método offline bloquea `TRANSFER_NIO`; encola con provisional `TMP-`; sincroniza pendiente y la quita; conflicto deja entrada `CONFLICT`; error de red deja `PENDING`; dos entradas mismo stop no duplican por idempotencyKey.
- [ ] Correr test y ver fallo inicial.
- [ ] Implementar módulo.
- [ ] Verificar tests verdes y `tsc --noEmit`.

### Task 2: UI de contingencia offline y comprobante provisional

**Files:**
- Create: `frontend/src/components/ProvisionalReceipt.tsx`
- Modify: `frontend/src/views/DeliveriesView.tsx`
- Modify: `frontend/src/styles.css` si hace falta

**Interfaces:**
- `ProvisionalReceipt({ entry, onClose })` imprime/muestra: “COMPROBANTE PROVISIONAL”, `PENDIENTE DE SINCRONIZAR`, código `TMP-...`, guía, resultado, monto/método, fecha local, advertencia de que el recibo oficial `REC-RUTA-...` se emitirá al sincronizar.
- `DeliveriesView`: cuando `offline` está activo o `navigator.onLine === false`, `submit` valida medio permitido, encola en IndexedDB y muestra `ProvisionalReceipt` sin llamar API. Botón “Sincronizar pendientes (N)”, auto-sync en evento `online`, indicador de pendientes/conflictos, y bloqueo de botón Liquidar si la ruta tiene pendientes locales.

- [ ] Corregir `__BADGE__` reemplazándolos por componente/badge real (estado de ruta/parada y zona activa/inactiva).
- [ ] Integrar cola, recibo provisional, sincronización y bloqueo de liquidación.
- [ ] Mantener 401 → logout sin borrar cola.
- [ ] Build frontend y tests.

### Task 3: Verificación y entrega

- [ ] `npm.cmd --workspace frontend test`
- [ ] `npm.cmd --workspace frontend run build`
- [ ] `npm.cmd --workspace backend run typecheck`
- [ ] `npm.cmd --workspace backend test` con PostgreSQL local
- [ ] `node scripts/check-safe-tracked.mjs`
- [ ] Revisión fresca, commit, merge a `main`, push, redeploy Coolify si hay acceso y verificación pública.
