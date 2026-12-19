# T11 — Clientes y Guías (Alta Idempotente, Listado y Anulación) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implementar el upsert no destructivo de clientes por WhatsApp E.164 y el ciclo inicial de guías (`POST /shipments` idempotente, `GET /shipments`, `GET /shipments/:id`, `POST /shipments/:id/cancel`) con snapshot de tarifa, descuento, IVA y sucursal.

**Architecture:** Servicios Prisma transaccionales con locks de aplicación (`pg_advisory_xact_lock`), rutas Express con Zod estricto, RBAC por rol y sucursal. La creación calcula con `quoteShipment`, congela snapshots en `Shipment` y registra `ShipmentEvent`/`AuditLog`. La anulación bloquea fila, impide estados terminales o guías con pagos (hasta implementar reembolsos), marca `ANULADO` y audita sin borrar.

**Tech Stack:** Node 22, TypeScript 5.9, Express 4, Prisma 6, PostgreSQL 16, Zod, Vitest, Supertest.

**Spec:** `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` §3.1, §3.2, §3.5, §3.13, §3.16, §3.19.

## Global Constraints

- Moneda funcional `NIO`; montos `Decimal(14,2)` y `ROUND_HALF_UP`; snapshots de guía inmutables.
- Único flag IVA `Tariff.isTaxable`; prohibido `applyTax`/`taxExempt` (rechazar con 400).
- `idempotencyKey` UUID obligatorio y único; reintento devuelve la misma guía sin duplicar eventos/auditoría.
- `branchId` obligatorio; `assertBranchAccess` en toda operación; `ADMIN` accede a todas, resto solo asignadas.
- `customerId` nullable en modelo, pero alta por mostrador exige cliente existente.
- No exponer secretos ni datos sensibles; auditoría sin contraseñas.
- Tests con PostgreSQL real (`TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55432/paqueteria_erp_test`).

---

### Task 1: Clientes — normalización WhatsApp, upsert no destructivo y consulta

**Files:**
- Create: `backend/src/utils/phone.ts`
- Create: `backend/src/services/customer.service.ts`
- Create: `backend/src/routes/customer.routes.ts`
- Create: `backend/tests/phone.test.ts`
- Create: `backend/tests/db/customer-routes.test.ts`
- Modify: `backend/src/app.ts`

**Interfaces:**
- Produces: `normalizeNicaraguaPhone(raw: string): string` (E.164 `505XXXXXXXX`, error `HttpError(422, 'INVALID_PHONE')`).
- Produces: `upsertCustomer(prisma, input, userId, ip?)`, `listCustomers(prisma, search?)`, `getCustomer(prisma, id)`, `updateCustomer(prisma, id, input, userId, ip?)`, `serializeCustomer(customer)`.
- Routes: `GET /api/v1/customers` (ADMIN, CAJERO, OPERADOR_BODEGA, CONTADOR), `GET /:id`, `POST /` (upsert, 201 creado / 200 existente), `PATCH /:id` (crédito solo ADMIN).

- [ ] **Step 1:** Test unitario de teléfono: `8888-8888`, `+505 8888 8888`, `50588888888` → `50588888888`; inválidos → 422 `INVALID_PHONE`.
- [ ] **Step 2:** Test DB de rutas: crear cliente con `CLI-001`, opt-in explícito; reintento mismo teléfono normalizado reutiliza código, no sobrescribe nombre/datos fiscales y rellena solo vacíos; `creditEnabled` prohibido para CAJERO (403); PATCH crédito ADMIN; búsqueda por nombre/teléfono/código; 401 sin token.
- [ ] **Step 3:** Implementar servicio/rutas con transacción y `pg_advisory_xact_lock('customer-code')`, auditoría `CUSTOMER_CREATED`/`CUSTOMER_UPDATED`, montar en `app.ts`.
- [ ] **Step 4:** Ejecutar tests, typecheck y commit `feat: add customer upsert and query routes`.

### Task 2: Alta de guía idempotente con snapshot

**Files:**
- Create: `backend/src/services/shipment.service.ts`
- Modify: `backend/src/routes/shipment.routes.ts`
- Create: `backend/tests/db/shipment-create.test.ts`

**Interfaces:**
- `createShipment(prisma, input, userId, ip?)` → `{ shipment, replayed }`.
- `POST /api/v1/shipments` (ADMIN, CAJERO, OPERADOR_BODEGA), body estricto: `idempotencyKey` UUID, `branchId`, `customerId`, `tariffId`, `weightLb` decimal 4, `lengthIn/widthIn/heightIn` opcionales, `isSpecialArticle`, `declaredValueUsd`, `codAmountNio`, `paymentMode` (`PREPAID|FREIGHT_COLLECT|CREDIT|COD`), `description` 3..300, `warehouseReceipt?`, `carrierTracking?`. Rechaza `applyTax`/`taxExempt`/`specialFeeAmount`.
- Snapshot: `modality`, `declaredWeightLb`, `weightLb`, `currency`, `exchangeRateUsed`, `tariffRateSnapshot`, `isTaxableSnapshot`, `discountPercent`, `discountAmountNio/Usd`, `subtotalOriginal`, `taxOriginal`, `totalOriginal`, `totalBaseNio`, `specialFeeAmount`, `paymentMode`, `whatsappOptIn`.
- Numeración global `PJ-<AIR|MAR|NAC>-00001` con advisory lock; evento inicial `REGISTRADO`; auditoría `SHIPMENT_CREATED`; si `warehouseReceipt` se crea/vincula `WarehouseReceipt` 1:N.
- Errores: 404 `CUSTOMER_NOT_FOUND`/`TARIFF_NOT_FOUND`/`BRANCH_NOT_FOUND`, 422 `BRANCH_INACTIVE`/`TARIFF_INACTIVE`, 403 `BRANCH_FORBIDDEN`, 409 `IDEMPOTENCY_CONFLICT`.
- Reintento misma clave y mismo payload → 200 y misma guía; payload distinto → 409; concurrencia misma clave o claves distintas no duplica ni repite `trackingCode`.

- [ ] **Step 1:** Test DB: creación congela snapshots, descuento e IVA correctos, evento/auditoría; replay no duplica; conflicto 409; sucursal ajena 403; `applyTax` 400; concurrencia de 2 altas con misma clave y 2 claves distintas.
- [ ] **Step 2:** Implementar `createShipment` y ruta; 201 en alta, 200 en replay.
- [ ] **Step 3:** Tests, typecheck y commit `feat: add idempotent shipment creation`.

### Task 3: Listado, detalle y anulación auditada

**Files:**
- Modify: `backend/src/services/shipment.service.ts`
- Modify: `backend/src/routes/shipment.routes.ts`
- Create: `backend/tests/db/shipment-query-cancel.test.ts`

**Interfaces:**
- `listShipments(prisma, auth, query)` → `{ shipments, pagination }`; filtros `branchId?`, `status?`, `customerId?`, `search?`, `page` (1+), `limit` (1..100). No-admin queda restringido a sus `branchIds`; `branchId` ajeno 403.
- `getShipment(prisma, auth, id)` → guía + eventos ordenados; 404 `SHIPMENT_NOT_FOUND`; 403 `BRANCH_FORBIDDEN`.
- `cancelShipment(prisma, id, auth, reason, userId, ip?)`; `POST /:id/cancel` (ADMIN, CAJERO), body `{ reason: 5..300 }` estricto.
- Anulación: bloquea fila `FOR UPDATE`, 404, 403, 409 `SHIPMENT_ALREADY_CANCELLED`, 409 `SHIPMENT_NOT_CANCELLABLE` para `ENTREGADO`/`DEVUELTO`/`ABANDONADO`/`EN_RUTA_ENTREGA`, 409 `CANCEL_PAID_REQUIRES_REFUND` si `paidBaseNio > 0` o existe asignación de pago. Marca `status=ANULADO`, `cancelledAt`, `cancellationReason`, `version+1`; crea evento `ANULADO` y auditoría `SHIPMENT_CANCELLED`. Nunca borra.

- [ ] **Step 1:** Tests DB: listado filtra por sucursal/estado/búsqueda y pagina; detalle 403/404; cancelar guía `REGISTRADO` cambia estado y audita; motivo inválido 400; doble cancelación 409; guía pagada 409; `ENTREGADO` 409; CAJERO permitido, CONTADOR 403.
- [ ] **Step 2:** Implementar servicio/rutas y serialización de decimales como strings.
- [ ] **Step 3:** Tests, typecheck y commit `feat: add shipment listing and audited cancellation`.

### Cierre

- [ ] Suite backend completa con PostgreSQL real, typecheck, build backend/frontend, `node scripts/check-safe-tracked.mjs`.
- [ ] Fusionar rama a `main`, push a `origin/main`, redeploy Coolify si no es automático, verificar `https://paquetesshop.rinconmix.store/api/v1/health` y `/api/v1/shipments` sin token → 401.
