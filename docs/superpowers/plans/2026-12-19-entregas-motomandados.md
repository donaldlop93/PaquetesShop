# Entregas y Motomandados — Plan de Implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implementar zonas de entrega, rutas de motomandados, intentos de entrega, comprobante `REC-RUTA-...` y liquidación de ruta con asiento contable.

**Architecture:** Servicios transaccionales con Prisma y bloqueo `FOR UPDATE`; las rutas delegan en `delivery-zone.service.ts`, `delivery-run.service.ts` y `delivery-stop.service.ts`. El frontend consume los endpoints mediante `api.ts` y agrega una vista de Entregas para despacho y repartidor.

**Tech Stack:** Node 22, TypeScript 5.9, Express 4, Prisma 6, PostgreSQL 16, Zod, React 19, Vite 8.

**Spec:** `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` §3.15, §3.18–§3.20, §8 `T16`; `docs/spec/REQUERIMIENTOS_TECNICOS_COMPLETOS.md` §4.3 y §7.1.

## Global Constraints

- Pesos y montos exactos con `decimal.js`, `ROUND_HALF_UP`, `NIO` 2 decimales.
- `branchId` obligatorio y validado con `assertBranchAccess`.
- Offline solo `CASH_NIO`, `CASH_USD`, `PREPAID_OR_CREDIT`; `TRANSFER_NIO` prohibido offline.
- Dos intentos incluidos; fallo incrementa `deliveryAttemptCount` y devuelve la guía a `EN_BODEGA_JINOTEGA`.
- Efectivo de ruta queda bajo custodia del repartidor y entra a caja al liquidar la ruta.
- Comprobante oficial `REC-RUTA-YYYYMM-NNNNNN`; duplicados con misma `idempotencyKey` devuelven el mismo resultado.

---

### Task 1: Esquema y migración de soporte

**Files:**
- Modify: `backend/prisma/schema.prisma`
- Create: `backend/prisma/migrations/20261219020000_delivery_run_settlement/migration.sql`

- [ ] Agregar `DeliveryRun.settledCashSessionId`, `DeliveryStop.completionIdempotencyKey`, `DeliveryStop.deliveryReceiptId` y relaciones.
- [ ] Crear migración SQL con columnas, FKs e índices únicos.
- [ ] Ejecutar `prisma generate`, `prisma migrate deploy` y typecheck.

### Task 2: Zonas de entrega

**Files:**
- Test: `backend/tests/db/delivery-routes.test.ts`
- Create: `backend/src/services/delivery-zone.service.ts`
- Create: `backend/src/routes/deliveryZone.routes.ts`
- Modify: `backend/src/app.ts`

- [ ] `GET /api/v1/delivery-zones?branchId=...` autenticado; `POST` y `PATCH /:id` solo `ADMIN`.
- [ ] Validar nombre único por sucursal, tarifa `feeNio` no negativa, estado activo.
- [ ] Auditar creación/actualización.

### Task 3: Rutas, paradas y comprobante

**Files:**
- Create: `backend/src/services/delivery-run.service.ts`
- Create: `backend/src/services/delivery-stop.service.ts`
- Create: `backend/src/routes/deliveryRun.routes.ts`
- Create: `backend/src/routes/deliveryStop.routes.ts`
- Modify: `backend/src/app.ts`

- [ ] `GET /api/v1/delivery-runs/couriers?branchId=...`.
- [ ] `POST /api/v1/delivery-runs` (ADMIN/CAJERO/OPERADOR_BODEGA): crea `DeliveryRun`, `DeliveryStop` por guía elegible `EN_BODEGA_JINOTEGA` con cliente y sucursal, congela zona/tarifa, pasa guía a `EN_RUTA_ENTREGA` con evento, valida 2 intentos y tarifa para reenvío.
- [ ] `GET /api/v1/delivery-runs` y `GET /api/v1/delivery-runs/:id` con alcance de sucursal y filtro de repartidor.
- [ ] `PATCH /api/v1/delivery-stops/:id/complete` (ADMIN/REPARTIDOR): idempotente por `idempotencyKey`; `DELIVERED` crea `DeliveryReceipt` oficial `REC-RUTA-...` con snapshot, actualiza guía a `ENTREGADO`; `FAILED_ATTEMPT` incrementa intentos y retorna a bodega; conflicto marca `syncConflict` y devuelve `409 SYNC_CONFLICT`; offline bloquea transferencia.

### Task 4: Liquidación de ruta

**Files:**
- Modify: `backend/src/services/delivery-run.service.ts`
- Modify: `backend/src/services/cash-session.service.ts`
- Test: `backend/tests/db/delivery-routes.test.ts`

- [ ] `POST /api/v1/delivery-runs/:id/settle` (ADMIN/CAJERO): exige sesión de caja abierta de la sucursal, cola sin pendientes ni conflictos; suma efectivo/transferencias; registra asiento `COURIER_SETTLEMENT`; marca ruta y paradas liquidadas; auditar.
- [ ] Cierre de caja incluye efectivo NIO/USD de rutas liquidadas en la sesión.

### Task 5: Frontend y verificación

**Files:**
- Create: `frontend/src/views/DeliveriesView.tsx`
- Modify: `frontend/src/api.ts`, `frontend/src/App.tsx`, `frontend/src/views/DashboardView.tsx`, `frontend/src/styles.css`

- [ ] Vista con pestañas Rutas/Zonas, creación de ruta, detalle, completar parada y liquidar; acceso `REPARTIDOR` solo a sus rutas.
- [ ] Tests backend con PostgreSQL real, tests/build frontend, typecheck, `check-safe-tracked`, revisión y despliegue.
