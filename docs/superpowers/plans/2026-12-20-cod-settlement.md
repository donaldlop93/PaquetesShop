# CodSettlement Formal (Liquidaciones COD) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implementar el submayor formal de liquidaciones COD a comercios, reconociendo el recaudo COD como pasivo `2103.01` hasta su liquidación, con comisión de recaudo, pago por banco o caja y antigüedad/lista de pendientes.

**Architecture:** Se agrega `CodSettlement` y los acumuladores `Shipment.codCollectedNio` / `DeliveryStop.codCollectedNio`. Solo las guías `paymentMode = COD` cambian: el cobro en mostrador exige pago completo (flete + COD), el cobro en ruta separa flete y COD, y la liquidación de ruta acredita `2103.01` por el COD recaudado. El pago al comercio debita `2103.01`, acredita `4101.03` por comisión y `1101.01`/`1102.01` por el neto. La lógica no-COD se mantiene idéntica.

**Tech Stack:** Node 22, TypeScript 5.9, Express 4, Prisma 6.19, PostgreSQL 16, Zod 3, React 19, Vite 8, Vitest, Supertest.

**Spec:** `docs/spec/REQUERIMIENTOS_TECNICOS_COMPLETOS.md` §4.1 #7–#8, §4.5, §5.1 matriz #4, modelo `CodSettlement` líneas 713–725, endpoint `POST /api/v1/cod-settlements` línea 1210; `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` Fase 2 T14B.

## Global Constraints

- Backend: Node 22 + TypeScript + Express 4 + Prisma 6 + PostgreSQL 16 + Zod. Frontend: React 19 + Vite 8.
- Moneda funcional `NIO`; `Decimal(14,2)`; redondeo `ROUND_HALF_UP` con `roundHalfUp`/`toDecimal`.
- Todo evento financiero crea `JournalEntry` balanceado dentro de `prisma.$transaction`; asientos publicados inmutables; período cerrado bloqueado por trigger SQL.
- Cuentas: `2103.01` Valores Recaudados COD por Liquidar; `4101.02` Ingresos por Flete; `2102.01` IVA Débito Fiscal; `4101.03` Ingresos por Comisiones de Recaudo COD; `1101.01` Caja NIO; `1102.01` Bancos NIO.
- En recaudo COD: Dr caja/banco por flete + COD; Cr `4101.02` flete neto; Cr `2102.01` IVA del flete; Cr `2103.01` mercadería COD. En liquidación: Dr `2103.01` bruto; Cr `4101.03` comisión; Cr `1101.01`/`1102.01` neto.
- RBAC por sucursal; `CAJERO` solo opera caja (`1101.01`) en liquidaciones COD; nunca confiar en filtros solo del frontend.
- Pago en efectivo exige `CashRegisterSession` `OPEN` de la misma sucursal y del cajero o `ADMIN`.
- No modificar comportamiento no-COD de pagos, entregas, liquidación de ruta, arqueo ni asientos: los tests existentes deben seguir verdes sin cambiar sus expectativas.
- Sin secretos en código, tests, docs ni logs.
- Trabajar en la rama `feat/fase2-cod-settlement` del worktree actual. Un commit por tarea.
- Base de prueba local: `TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55432/paqueteria_erp_test`.

## Review Focus

1. **Mezcla de pagos COD y no-COD:** un pago con asignaciones a una guía COD y otra normal debe cuadrar el asiento y actualizar cada guía correctamente; el crédito debe rechazarse si hay cualquier asignación COD. Cubrir en Task 2.
2. **Redondeo de IVA en pagos parciales:** el IVA reconocido por pagos parciales debe acumular exactamente `taxNio` al completar el flete, sin centavos colgantes. Cubrir en Task 2 y Task 4.
3. **Cobro ruta COD con tarifa de entrega:** el monto exigido incluye flete pendiente + COD pendiente + `deliveryFeeNio`; el asiento no debe duplicar el ingreso por tarifa de entrega ni tocar guías no-COD. Cubrir en Task 3 y Task 4.
4. **Liquidación duplicada/concurrente:** dos solicitudes simultáneas para la misma guía solo generan una `CodSettlement` y un asiento; la segunda responde conflicto. Cubrir en Task 5.
5. **Arqueo con pago COD en efectivo:** una liquidación COD en caja reduce el efectivo esperado de su sesión; efectivo insuficiente al cerrar sigue bloqueando con `INVALID_CASH_BALANCE`. Cubrir en Task 6.

---

### Task 1: Schema Prisma y migración CodSettlement

**Files:**
- Modify: `backend/prisma/schema.prisma`
- Create: `backend/prisma/migrations/20261220120000_cod_settlement/migration.sql`
- Test: `backend/tests/schema-finance.test.ts`

**Interfaces:**
- Consumes: modelos `Shipment`, `Customer`, `Branch`, `CashRegisterSession`.
- Produces: modelo `CodSettlement`; campos `Shipment.codCollectedNio`, `DeliveryStop.codCollectedNio`; relaciones `Shipment.codSettlement`, `Customer.codSettlements`, `Branch.codSettlements`, `CashRegisterSession.codSettlements`.

- [ ] **Step 1: Agregar test fallido de schema en `schema-finance.test.ts`**

Agregar `'CodSettlement'` a `financeModels`. Agregar test:

```ts
it('defines formal cod settlements and COD collected accumulators', () => {
  expect(model('CodSettlement')).toBeTruthy();
  for (const name of ['shipmentId', 'customerId', 'branchId', 'grossCodNio', 'commissionNio', 'netPayableNio', 'paymentAcctCode', 'settledById', 'settledAt']) {
    expect(field('CodSettlement', name)).toBeTruthy();
  }
  expect(field('CodSettlement', 'shipmentId')?.isUnique).toBe(true);
  expect(field('Shipment', 'codCollectedNio')).toBeTruthy();
  expect(field('DeliveryStop', 'codCollectedNio')).toBeTruthy();
});
```

- [ ] **Step 2: Ejecutar y ver fallo**

Run: `cd backend; npx vitest run tests/schema-finance.test.ts`
Expected: FAIL porque `CodSettlement` y `codCollectedNio` no existen.

- [ ] **Step 3: Implementar schema y migración**

En `schema.prisma`:
- `Shipment`: agregar `codCollectedNio Decimal @default(0) @db.Decimal(14, 2)` y `codSettlement CodSettlement?`.
- `DeliveryStop`: agregar `codCollectedNio Decimal @default(0) @db.Decimal(14, 2)`.
- `Customer`, `Branch`, `CashRegisterSession`: agregar `codSettlements CodSettlement[]`.
- Nuevo modelo:

```prisma
model CodSettlement {
  id             String               @id @default(cuid())
  shipmentId     String               @unique
  shipment       Shipment             @relation(fields: [shipmentId], references: [id])
  customerId     String
  customer       Customer             @relation(fields: [customerId], references: [id])
  branchId       String
  branch         Branch               @relation(fields: [branchId], references: [id])
  grossCodNio    Decimal              @db.Decimal(14, 2)
  commissionNio  Decimal              @db.Decimal(14, 2)
  netPayableNio  Decimal              @db.Decimal(14, 2)
  paymentAcctCode String
  cashSessionId  String?
  cashSession    CashRegisterSession? @relation(fields: [cashSessionId], references: [id])
  journalEntryId String?
  settledById    String
  settledAt      DateTime             @default(now())

  @@index([branchId, settledAt])
  @@index([customerId, settledAt])
  @@index([cashSessionId])
}
```

Crear migración SQL con `ALTER TABLE "Shipment" ADD COLUMN "codCollectedNio" ... DEFAULT 0`, igual en `"DeliveryStop"`, `CREATE TABLE "CodSettlement"` con FKs e índices. No hay backfill de recaudos COD históricos porque el sistema previo no separaba flete/COD; los valores existentes quedan en 0.

- [ ] **Step 4: Generar/aplicar migración local y verificar**

Run:
```powershell
cd backend
npx prisma validate
npx prisma migrate deploy
npx prisma generate
npx vitest run tests/schema-finance.test.ts
npm run typecheck
```
Expected: PASS, `Database schema is up to date!`.

- [ ] **Step 5: Commit**

```bash
git add backend/prisma/schema.prisma backend/prisma/migrations/20261220120000_cod_settlement/migration.sql backend/tests/schema-finance.test.ts
git commit -m "feat(cod): add formal COD settlement schema"
```

---

### Task 2: Cobro COD en mostrador y serialización

**Files:**
- Modify: `backend/src/services/payment.service.ts`
- Modify: `backend/src/services/shipment.service.ts`
- Test: `backend/tests/db/payment-routes.test.ts`
- Test: `backend/tests/db/shipment-create.test.ts`

**Interfaces:**
- Consumes: `Shipment.codCollectedNio`, `Shipment.paymentMode`, `Shipment.codAmountNio`.
- Produces: `createPayment` acepta asignaciones COD por el total pendiente `(totalBaseNio - paidBaseNio) + (codAmountNio - codCollectedNio)`; errores `COD_CREDIT_NOT_ALLOWED` (422) y `COD_FULL_PAYMENT_REQUIRED` (422); `serializeShipment` incluye `codCollectedNio: string`.

- [ ] **Step 1: Agregar tests fallidos**

En `shipment-create.test.ts`, agregar en la aserción existente `codCollectedNio: '0.00'`.

En `payment-routes.test.ts`, agregar tests (usar fixtures locales y limpiar `CodSettlement`, `Payment`, `Shipment`, etc. como los tests actuales):
1. `it('collects full COD at counter and credits 2103.01 liability')`: guía COD con `totalBaseNio '200.00'`, `codAmountNio '150.00'`, `taxOriginal '0.00'`; pago `350.00` CASH_NIO sin crédito; esperar 201, `paidBaseNio '200.00'`, `codCollectedNio '150.00'`, sin `CustomerLedgerEntry`; asiento `PAYMENT` con Dr `1101.01` 350.00, Cr `4101.02` 200.00, Cr `2103.01` 150.00, sin línea `1103.01`.
2. `it('splits freight tax and COD liability for taxable COD shipments')`: `totalBaseNio '230.00'`, `subtotalOriginal '200.00'`, `taxOriginal '30.00'`, `codAmountNio '100.00'`, `isTaxableSnapshot true`; pago 330.00; esperar Cr `4101.02` 200.00, Cr `2102.01` 30.00, Cr `2103.01` 100.00.
3. `it('rejects credit and partial payment for COD allocations')`: con `useCredit: true` -> 422 `COD_CREDIT_NOT_ALLOWED`; con allocation `'100.00'` -> 422 `COD_FULL_PAYMENT_REQUIRED`; sin cambios de saldo ni asiento.
4. `it('keeps non-COD mixed payment behavior unchanged')`: pago mixto COD completo + guía `FREIGHT_COLLECT`; COD acredita `4101.02`/`2103.01` y la no-COD sigue acreditando `1103.01` por su parte pagada.

- [ ] **Step 2: Ejecutar y ver fallo**

Run: `cd backend; npx vitest run tests/db/payment-routes.test.ts tests/db/shipment-create.test.ts`
Expected: FAIL en los nuevos casos; tests existentes PASS.

- [ ] **Step 3: Implementar en `payment.service.ts` y `shipment.service.ts`**

En `createPayment`:
- Detectar `hasCodAllocation = allocations.some(a => shipment.paymentMode === 'COD')`.
- Si `hasCodAllocation && (useCredit || creditPortion > 0)` -> `HttpError(422, 'COD_CREDIT_NOT_ALLOWED', ...)`.
- Para cada guía COD: `freightOutstanding = roundHalfUp(totalBaseNio - paidBaseNio)`, `codOutstanding = roundHalfUp(codAmountNio - codCollectedNio)`, `codDue = roundHalfUp(freightOutstanding + codOutstanding)`. Rechazar si `codAmountNio <= 0` (`COD_NOT_APPLICABLE` 422) o si `allocation !== codDue` (`COD_FULL_PAYMENT_REQUIRED` 422). No aplicar FIFO de `CustomerLedgerEntry`; actualizar en la misma transacción `paidBaseNio: totalBaseNio`, `codCollectedNio: codAmountNio`.
- Para guías COD calcular `taxNio = currency === 'USD' ? roundHalfUp(taxOriginal * exchangeRateUsed) : roundHalfUp(taxOriginal)`. `taxPortion = roundHalfUp(taxNio * (paidBefore + freightOutstanding) / totalBaseNio) - roundHalfUp(taxNio * paidBefore / totalBaseNio)`. `netFreight = roundHalfUp(freightOutstanding - taxPortion)`.
- Construir créditos del asiento: no-COD pagado -> `1103.01` (comportamiento actual); por cada COD: `4101.02` por `netFreight`, `2102.01` por `taxPortion` si `> 0`, `2103.01` por `codOutstanding`. Sin asignaciones COD, el arreglo de líneas debe ser idéntico al actual.
- En `shipment.service.ts`, agregar `codCollectedNio: shipment.codCollectedNio.toFixed(2)` en la serialización.

- [ ] **Step 4: Verificar**

Run: `cd backend; npx vitest run tests/db/payment-routes.test.ts tests/db/shipment-create.test.ts tests/db/accounting-service.test.ts; npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/services/payment.service.ts backend/src/services/shipment.service.ts backend/tests/db/payment-routes.test.ts backend/tests/db/shipment-create.test.ts
git commit -m "feat(cod): collect COD at counter with liability split"
```

---

### Task 3: Cobro COD en entrega de ruta

**Files:**
- Modify: `backend/src/services/delivery-stop.service.ts`
- Test: `backend/tests/db/delivery-routes.test.ts`

**Interfaces:**
- Consumes: `Shipment.codCollectedNio`, `Shipment.codAmountNio`, `DeliveryStop.codCollectedNio`.
- Produces: `completeDeliveryStop` para guía COD exige `collectedBase === freightOutstanding + codOutstanding + stop.deliveryFeeNio`; error `COD_COLLECTION_MISMATCH` (422); actualiza `stop.codCollectedNio`, `shipment.paidBaseNio` solo por flete y `shipment.codCollectedNio` por COD; snapshot REC-RUTA agrega `codAmountNio` y `codCollectedNio` solo para COD.

- [ ] **Step 1: Agregar tests fallidos en `delivery-routes.test.ts`**

1. `it('records COD delivery splitting freight and COD accumulators')`: guía COD `totalBaseNio '200.00'`, `codAmountNio '150.00'`, `stop.deliveryFeeNio '45.00'`; completar stop CASH_NIO con `collectedNio: 395`; esperar stop `codCollectedNio '150.00'`, shipment `paidBaseNio '200.00'`, `codCollectedNio '150.00'`, `status ENTREGADO`; receipt snapshot contiene `codAmountNio: '150.00'` y `codCollectedNio: '150.00'`.
2. `it('rejects COD delivery with wrong collected amount')`: con `350` -> 422 `COD_COLLECTION_MISMATCH`; stop sigue PENDING, shipment sigue `EN_RUTA_ENTREGA`.
3. `it('rejects PREPAID_OR_CREDIT for COD deliveries')`: -> 422 `COD_COLLECTION_MISMATCH` (o `COD_NOT_COLLECTED` si se valida antes; fijar el comportamiento implementado en un solo test).

- [ ] **Step 2: Ejecutar y ver fallo**

Run: `cd backend; npx vitest run tests/db/delivery-routes.test.ts`
Expected: nuevos tests FAIL; tests existentes PASS.

- [ ] **Step 3: Implementar en `delivery-stop.service.ts`**

Para `shipment.paymentMode === 'COD'`:
- `freightOutstanding = roundHalfUp(totalBaseNio - paidBaseNio)`, `codOutstanding = roundHalfUp(codAmountNio - codCollectedNio)`, `expectedCollected = roundHalfUp(freightOutstanding + codOutstanding + stop.deliveryFeeNio)`.
- Si `collectionMethod === 'PREPAID_OR_CREDIT'` o `codAmountNio <= 0` -> 422 `COD_COLLECTION_MISMATCH`.
- Si `collectedBase !== expectedCollected` -> 422 `COD_COLLECTION_MISMATCH`.
- En el update del stop guardar `codCollectedNio: codOutstanding.toFixed(2)`. En el update de shipment: `paidBaseNio: { increment: freightOutstanding.toFixed(2) }`, `codCollectedNio: { increment: codOutstanding.toFixed(2) }`.
- En el snapshot REC-RUTA, solo si COD, agregar `codAmountNio: shipment.codAmountNio.toFixed(2)`, `codCollectedNio: codOutstanding.toFixed(2)`.
- Guías no-COD: código y snapshot sin cambios.

- [ ] **Step 4: Verificar**

Run: `cd backend; npx vitest run tests/db/delivery-routes.test.ts; npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/services/delivery-stop.service.ts backend/tests/db/delivery-routes.test.ts
git commit -m "feat(cod): split COD collection on field delivery"
```

---

### Task 4: Liquidación de ruta COD y entrega por lote

**Files:**
- Modify: `backend/src/services/delivery-run.service.ts`
- Modify: `backend/src/services/batch-deliver.service.ts`
- Test: `backend/tests/db/delivery-routes.test.ts`
- Test: `backend/tests/db/batch-deliver.test.ts`

**Interfaces:**
- Consumes: `DeliveryStop.codCollectedNio`, `Shipment.codCollectedNio`, `Shipment.codAmountNio`.
- Produces: `settleDeliveryRun` acredita `2103.01`/`4101.02`/`2102.01`/`4101.01` para stops COD y conserva `1103.01` para stops no-COD; `batchDeliverShipments` rechaza COD no cobrado con 422 `COD_NOT_COLLECTED` y agrega totales COD al snapshot REC-LOTE solo si hay COD.

- [ ] **Step 1: Agregar tests fallidos**

En `delivery-routes.test.ts`:
1. `it('settles COD route collections into freight tax commission liability and fee')`: ruta con stop COD entregado: flete `200.00`, IVA `30.00` (`totalBaseNio '230.00'`), COD `100.00`, delivery fee `45.00`, cobrado CASH_NIO `375.00`, courierFee 0. Al liquidar: asiento `COURIER_SETTLEMENT` con Dr `1101.01` 375.00, Cr `4101.02` 200.00, Cr `2102.01` 30.00, Cr `2103.01` 100.00, Cr `4101.01` 45.00; sin líneas `1103.01`; run `expectedCashNio '375.00'`.
2. `it('keeps non-COD route settlement journal unchanged when mixed with COD')`: ruta con un stop no-COD y uno COD; la parte no-COD acredita `1103.01` por su base y débito/crédito de deliveryFee como antes; la parte COD usa las cuentas nuevas; el asiento cuadra.

En `batch-deliver.test.ts`:
3. `it('rejects batch delivery of COD shipment not fully collected')`: guía COD con `codCollectedNio = 0` -> 422 `COD_NOT_COLLECTED`.
4. `it('delivers COD shipment fully paid at counter')`: `paidBaseNio = totalBaseNio`, `codCollectedNio = codAmountNio`; entrega OK, snapshot REC-LOTE incluye `codCollectedNio`.

- [ ] **Step 2: Ejecutar y ver fallo**

Run: `cd backend; npx vitest run tests/db/delivery-routes.test.ts tests/db/batch-deliver.test.ts`
Expected: nuevos tests FAIL; existentes PASS.

- [ ] **Step 3: Implementar en `delivery-run.service.ts` y `batch-deliver.service.ts`**

En `settleDeliveryRun`, cargar cada stop con `shipment` (o mapa por `shipmentId`). Acumular:
- `nonCodCollectedBase`, `nonCodDeliveryFees`, `codDeliveryFees` (para stops COD), y por cada stop COD: `taxPortion = roundHalfUp(taxNio * paidAfter / totalBaseNio) - roundHalfUp(taxNio * paidBefore / totalBaseNio)`, con `paidAfter = shipment.paidBaseNio`, `paidBefore = max(0, paidAfter - freightCollected)`, `freightCollected = stopBase - stop.codCollectedNio - stop.deliveryFeeNio`, `taxNio` como en Task 2. Acumular `codLiability += stop.codCollectedNio`, `codTax += taxPortion`, `codFreightNet += freightCollected - taxPortion`.
- Líneas: mantener débitos Dr `1101.01` cashNio, Dr `1101.02` cashUsdBase, Dr `1102.01` transferNio. Si existe cualquier monto no-COD: Cr `1103.01` `nonCodCollectedBase`. Si hay COD: Cr `2103.01` `codLiability`, Cr `4101.02` `codFreightNet`, Cr `2102.01` `codTax` si `>0`. Para tarifas de entrega: Dr `1103.01` `nonCodDeliveryFees`, Cr `4101.01` `nonCodDeliveryFees + codDeliveryFees` (si el total `>0`). Si no hay stops COD, las líneas deben ser idénticas a las actuales (Cr `1103.01` collectedBase, Dr `1103.01` deliveryFees, Cr `4101.01` deliveryFees). Mantener courierFee y resto igual.

En `batchDeliverShipments`:
- Antes de entregar, para cada guía COD: si `paidBaseNio < totalBaseNio || codCollectedNio < codAmountNio` -> 422 `COD_NOT_COLLECTED`.
- En snapshot REC-LOTE, solo si hay COD, agregar `codCollectedNio` con la suma de `codCollectedNio` (string 2 decimales). No cambiar snapshot ni montos no-COD.

- [ ] **Step 4: Verificar**

Run: `cd backend; npx vitest run tests/db/delivery-routes.test.ts tests/db/batch-deliver.test.ts tests/db/cash-session-routes.test.ts; npm run typecheck`
Expected: PASS; test existente de liquidación no-COD intacto.

- [ ] **Step 5: Commit**

```bash
git add backend/src/services/delivery-run.service.ts backend/src/services/batch-deliver.service.ts backend/tests/db/delivery-routes.test.ts backend/tests/db/batch-deliver.test.ts
git commit -m "feat(cod): recognize COD liability on route and batch delivery"
```

---

### Task 5: Servicio y rutas de liquidación COD

**Files:**
- Create: `backend/src/services/cod-settlement.service.ts`
- Create: `backend/src/routes/codSettlement.routes.ts`
- Modify: `backend/src/app.ts`
- Test: `backend/tests/db/cod-settlement-routes.test.ts`

**Interfaces:**
- Consumes: `postJournalEntryInTransaction`, `assertBranchAccess`, `requireAuth`, `requireRole`, `parseBody`, `HttpError`, `asyncHandler`, `roundHalfUp`.
- Produces:
  - `createCodSettlement(prisma, auth, input)` -> `Promise<{ settlement: SerializedCodSettlement; replayed: false }>`; no existe replay idempotente, duplicado = 409.
  - `listCodSettlements(prisma, auth, query: { branchId?: string; customerId?: string })`
  - `listPendingCodSettlements(prisma, auth, query: { branchId?: string })`
  - `serializeCodSettlement(row)` shape: `{ id, shipmentId, trackingCode, customerId, customerName, branchId, grossCodNio, commissionNio, netPayableNio, paymentAcctCode, cashSessionId, journalEntryId, settledById, settledAt }` con montos string 2 decimales.
  - Router montado en `/api/v1/cod-settlements`:
    - `GET /` (ADMIN, CAJERO, CONTADOR)
    - `GET /pending` (ADMIN, CAJERO, CONTADOR)
    - `POST /` (ADMIN, CAJERO, CONTADOR)
  - Body POST: `{ shipmentId: string, commissionNio?: string|number >=0 <= gross, paymentAcctCode: '1101.01'|'1102.01', cashSessionId?: string|null }`.
  - Pending row shape: `{ shipmentId, trackingCode, customerId, customerName, branchId, totalBaseNio, paidBaseNio, codAmountNio, codCollectedNio, deliveredAt }`.

- [ ] **Step 1: Crear test fallido `backend/tests/db/cod-settlement-routes.test.ts`**

Seguir `tests/db/payable-routes.test.ts`/`expense-routes.test.ts` para auth, fixtures y limpieza (usar `session_replication_role = replica` en cleanup, borrar `CodSettlement`/`JournalLine`/`JournalEntry`/`Shipment`/`Supplier` etc. de pruebas; entorno `TEST_DATABASE_URL`). Casos mínimos:
1. `it('settles COD by bank with commission and balanced journal')`: guía COD `totalBaseNio '200.00'`, `codAmountNio '150.00'`, `paidBaseNio '200.00'`, `codCollectedNio '150.00'`, status `ENTREGADO`, `branchId` con acceso; `POST` `{ shipmentId, commissionNio: '10.00', paymentAcctCode: '1102.01' }` como CONTADOR/ADMIN. Esperar 201: `grossCodNio '150.00'`, `commissionNio '10.00'`, `netPayableNio '140.00'`, `cashSessionId null`, `journalEntryId` no nulo; asiento `COD_SETTLEMENT` balanceado con Dr `2103.01` 150.00, Cr `4101.03` 10.00, Cr `1102.01` 140.00; auditoría `COD_SETTLEMENT_CREATED`.
2. `it('settles COD in cash with an open cash session of the same branch')`: sesión OPEN del usuario/ADMIN, `paymentAcctCode '1101.01'`, `cashSessionId`; 201; asiento Cr `1101.01` neto; settlement ligado a la sesión.
3. `it('rejects cash settlement without valid open session')`: sin `cashSessionId` -> 422 `CASH_SESSION_REQUIRED`; sesión CLOSED -> 409 `CASH_SESSION_CLOSED`; sesión de otra sucursal -> 422 `CASH_SESSION_BRANCH_MISMATCH`; sesión de otro cajero no-ADMIN -> 403 `CASH_SESSION_FORBIDDEN`; `cashSessionId` con banco -> 422 `CASH_SESSION_NOT_APPLICABLE`.
4. `it('enforces roles and cash-only for CAJERO')`: CAJERO con `1102.01` -> 403 `CAJERO_CASH_ONLY`; CAJERO con caja y su sesión -> 201; rol no autorizado -> 403.
5. `it('validates COD state, commission and duplicates')`: commission > gross -> 422 `INVALID_COD_COMMISSION`; guía no COD -> 422 `COD_NOT_APPLICABLE`; no ENTREGADO -> 422 `COD_NOT_DELIVERED`; `codCollectedNio < codAmountNio` -> 422 `COD_NOT_COLLECTED`; segundo POST misma guía -> 409 `COD_ALREADY_SETTLED`; sin asiento duplicado. Concurrencia: dos POST simultáneos solo uno 201 y otro 409.
6. `it('lists pending and settled COD with branch access filtering')`: `/pending` devuelve guías COD entregadas, cobradas, sin settlement; excluye no-COD, no entregadas, no cobradas y liquidadas; `GET /` filtra por `branchId`/`customerId`; usuario de otra sucursal -> 403/lista vacía conforme a `assertBranchAccess` (documentar el comportamiento en el test).

- [ ] **Step 2: Ejecutar y ver fallo**

Run: `cd backend; npx vitest run tests/db/cod-settlement-routes.test.ts`
Expected: FAIL (módulo/ruta inexistente).

- [ ] **Step 3: Implementar servicio, rutas y montaje**

`cod-settlement.service.ts`:
- Transacción con advisory lock `cod-settlement:${shipmentId}` (usar `$executeRaw` con hashtext como en payable/payment) y `shipment.findUnique` incluyendo `customer`.
- Validar existencia (404 `SHIPMENT_NOT_FOUND`), `assertBranchAccess(auth, shipment.branchId)`, `paymentMode === 'COD' && codAmountNio > 0` (422 `COD_NOT_APPLICABLE`), `status === 'ENTREGADO'` (422 `COD_NOT_DELIVERED`), `roundHalfUp(codCollectedNio) >= roundHalfUp(codAmountNio)` (422 `COD_NOT_COLLECTED`).
- Existente `CodSettlement` por `shipmentId` -> 409 `COD_ALREADY_SETTLED`.
- `gross = roundHalfUp(codAmountNio)`, `commission = roundHalfUp(input.commissionNio ?? 0)`, rechazar `<0` o `> gross` -> 422 `INVALID_COD_COMMISSION`; `net = roundHalfUp(gross - commission)`.
- Cuenta: `1101.01` caja o `1102.01` banco; otra -> 422 `INVALID_PAYMENT_ACCOUNT`. CAJERO con `1102.01` -> 403 `CAJERO_CASH_ONLY`.
- Efectivo: `cashSessionId` requerido (422 `CASH_SESSION_REQUIRED`), buscar sesión (404 `CASH_SESSION_NOT_FOUND`), `status === 'OPEN'` (409 `CASH_SESSION_CLOSED`), misma sucursal (422 `CASH_SESSION_BRANCH_MISMATCH`), `cashierId === auth.userId || auth.role === 'ADMIN'` (403 `CASH_SESSION_FORBIDDEN`). Banco con `cashSessionId` -> 422 `CASH_SESSION_NOT_APPLICABLE`.
- Crear `CodSettlement` con branchId, customerId, paymentAcctCode, cashSessionId (null banco), gross/commission/net, settledById = auth.userId, settledAt = new Date(). Luego `postJournalEntryInTransaction` fecha de hoy, sourceModule `COD_SETTLEMENT`, sourceId settlement.id, branchId, createdById auth.userId, description `Liquidación COD ${shipment.trackingCode}`: Dr `2103.01` gross; Cr `4101.03` commission si >0; Cr `paymentAcctCode` net si >0. Actualizar `settlement.journalEntryId`; auditoría `COD_SETTLEMENT_CREATED` con metadata shipmentId/customerId/gross/commission/net/paymentAcctCode/cashSessionId.
- Validar balance con `roundHalfUp`; el ledger ya valida cuentas activas/período abierto. No crear `CustomerLedgerEntry` (no aplica a CxC).

`codSettlement.routes.ts`: schemas Zod strict; `commissionNio` acepta número o string con 2 decimales >=0; `paymentAcctCode` enum `['1101.01','1102.01']`; `cashSessionId` string nullable optional; `parseBody`; errores con `HttpError`; POST responde 201; GET list/pending 200.

`app.ts`: importar y montar `createCodSettlementRouter` en `/api/v1/cod-settlements` dentro de `if (locals.jwtSecret)`.

- [ ] **Step 4: Verificar**

Run: `cd backend; npx vitest run tests/db/cod-settlement-routes.test.ts; npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/services/cod-settlement.service.ts backend/src/routes/codSettlement.routes.ts backend/src/app.ts backend/tests/db/cod-settlement-routes.test.ts
git commit -m "feat(cod): add formal COD settlement ledger and routes"
```

---

### Task 6: Descontar pago COD en efectivo del arqueo

**Files:**
- Modify: `backend/src/services/cash-session.service.ts`
- Test: `backend/tests/db/cash-session-routes.test.ts`

**Interfaces:**
- Consumes: `CodSettlement` relation on `CashRegisterSession`.
- Produces: `computeExpectedCash` resta `sum(netPayableNio)` de `CodSettlement` con `cashSessionId = session.id` y `paymentAcctCode = '1101.01'` del efectivo NIO esperado.

- [ ] **Step 1: Agregar tests fallidos en `cash-session-routes.test.ts`**

1. `it('subtracts cash COD settlement from expected NIO')`: sesión abierta con `openingCashNio '500.00'`; crear settlement COD en efectivo por `netPayableNio '140.00'` ligado a la sesión; `GET`/cierre de sesión debe reportar `expectedCashNio '360.00'`; cerrar con `countedCashNio '360.00'` da varianza `'0.00'`.
2. `it('does not subtract bank COD settlement from cash')`: settlement con `paymentAcctCode '1102.01'` (sin sesión) no altera `expectedCashNio`.

- [ ] **Step 2: Ejecutar y ver fallo**

Run: `cd backend; npx vitest run tests/db/cash-session-routes.test.ts`
Expected: FAIL; el efectivo esperado no descuenta el pago COD.

- [ ] **Step 3: Implementar en `cash-session.service.ts`**

En la consulta de componentos de `computeExpectedCash` agregar `codSettlement.findMany({ where: { cashSessionId: session.id, paymentAcctCode: '1101.01' }, select: { netPayableNio: true } })`; restar la suma redondeada del NIO esperado. No modificar el cálculo USD ni los descuentos existentes.

- [ ] **Step 4: Verificar**

Run: `cd backend; npx vitest run tests/db/cash-session-routes.test.ts; npm run typecheck`
Expected: PASS; tests previos de arqueo intactos.

- [ ] **Step 5: Commit**

```bash
git add backend/src/services/cash-session.service.ts backend/tests/db/cash-session-routes.test.ts
git commit -m "feat(cod): subtract cash COD payouts from expected cash"
```

---

### Task 7: API frontend para COD

**Files:**
- Modify: `frontend/src/api.ts`
- Test: `frontend/src/api.test.ts`

**Interfaces:**
- Consumes: endpoints `/api/v1/cod-settlements`, `/api/v1/cod-settlements/pending`.
- Produces:
  - `Shipment.codCollectedNio: string`.
  - `CodSettlement`, `PendingCodSettlement`, `CreateCodSettlementInput`.
  - `listCodSettlements(token, query?: { branchId?: string; customerId?: string })`, `listPendingCodSettlements(token, branchId?: string)`, `createCodSettlement(token, input)` in api object.
  - `PaymentAccountCode` style union `'1101.01' | '1102.01'` for COD payout.

- [ ] **Step 1: Agregar tests fallidos en `frontend/src/api.test.ts`**

Tests:
1. `api.listCodSettlements` llama `GET /api/v1/cod-settlements?branchId=b1` con Authorization Bearer y devuelve arreglo.
2. `api.listPendingCodSettlements` llama `GET /api/v1/cod-settlements/pending?branchId=b1`.
3. `api.createCodSettlement` llama `POST /api/v1/cod-settlements` con JSON `{ shipmentId, commissionNio, paymentAcctCode, cashSessionId }` y devuelve settlement.

- [ ] **Step 2: Ejecutar y ver fallo**

Run: `cd frontend; npm test -- --run src/api.test.ts`
Expected: FAIL por métodos/tipos inexistentes.

- [ ] **Step 3: Implementar en `frontend/src/api.ts`**

Agregar:
```ts
export type CodPaymentAcctCode = '1101.01' | '1102.01';
export interface CodSettlement {
  id: string; shipmentId: string; trackingCode: string; customerId: string; customerName: string;
  branchId: string; grossCodNio: string; commissionNio: string; netPayableNio: string;
  paymentAcctCode: CodPaymentAcctCode; cashSessionId: string | null; journalEntryId: string | null;
  settledById: string; settledAt: string;
}
export interface PendingCodSettlement {
  shipmentId: string; trackingCode: string; customerId: string; customerName: string; branchId: string;
  totalBaseNio: string; paidBaseNio: string; codAmountNio: string; codCollectedNio: string; deliveredAt: string | null;
}
export interface CreateCodSettlementInput {
  shipmentId: string; commissionNio?: string; paymentAcctCode: CodPaymentAcctCode; cashSessionId?: string | null;
}
```
Agregar `codCollectedNio: string` a `Shipment` y los tres métodos al objeto `api` usando `request`/helper existente y `encodeURIComponent`/URLSearchParams como los métodos actuales.

- [ ] **Step 4: Verificar**

Run: `cd frontend; npm test -- --run src/api.test.ts; npm run build`
Expected: PASS y build OK.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/api.ts frontend/src/api.test.ts
git commit -m "feat(cod): add frontend COD settlement API types"
```

---

### Task 8: Pantalla de liquidaciones COD y ajustes de cobro

**Files:**
- Create: `frontend/src/views/CodSettlementsView.tsx`
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/views/PaymentsView.tsx`
- Modify: `frontend/src/views/DeliveriesView.tsx`

**Interfaces:**
- Consumes: API methods/types from Task 7; `getCurrentCashSession(token, branchId)`; props `{ token, role, branchId, branchName, onUnauthorized }` como `ExpensesView`.
- Produces: nav view `cod` con roles ADMIN/CAJERO/CONTADOR título `Liquidaciones COD`; listado de pendientes y liquidaciones; modal de liquidación; pagos COD con saldo pendiente completo; stop COD con monto por cobrar completo + deliveryFee y datos COD visibles.

- [ ] **Step 1: Implementar vista `CodSettlementsView.tsx`**

Seguir estructura visual/estado de `ExpensesView.tsx`/`ExpensesCxp.tsx` (fetch inicial, loading/error banners, refresh, branchName).
- Tabs `Pendientes` y `Liquidaciones`.
- `Pendientes`: carga `listPendingCodSettlements(token, branchId)` y `getCurrentCashSession(token, branchId)`; tabla con tracking, cliente, flete/COD/pagado/COD cobrado, entregada; botón `Liquidar` (deshabilitado si no cobrado).
- Modal `SettleCodModal`: muestra `grossCodNio` = `codAmountNio`, input comisión (default `'0.00'`, validar >=0 y <= gross, mostrar `netPayableNio = gross - commission`); select cuenta: `1102.01 Bancos NIO` y `1101.01 Caja NIO` (ocultar caja para CONTADOR; CAJERO solo caja); si caja exige sesión abierta actual, mostrar estado de sesión/error si no hay; enviar `createCodSettlement({ shipmentId, commissionNio, paymentAcctCode, cashSessionId })`; en éxito recargar pendientes/liquidaciones y cerrar; mostrar errores mapeados (`COD_NOT_COLLECTED`, `COD_ALREADY_SETTLED`, `CASH_SESSION_REQUIRED`, `INVALID_COD_COMMISSION`, `CAJERO_CASH_ONLY`).
- `Liquidaciones`: carga `listCodSettlements(token, { branchId })`; columnas tracking, cliente, bruto, comisión, neto pagado, cuenta, fecha, settledBy; formato moneda existente.
- Exportar `CodSettlementsView({ token, role, branchId, branchName, onUnauthorized }: { token: string; role: string; branchId: string; branchName: string; onUnauthorized: () => void })`.

- [ ] **Step 2: Integrar en `App.tsx`**

Agregar `'cod'` a `ViewId`, `NAV_ITEMS` item `{ id: 'cod', label: 'Liquidaciones COD', icon: 'receipt', roles: ['ADMIN','CAJERO','CONTADOR'] }` (usar patrón de iconos existente; si no existe `receipt` usar el icono válido más cercano), `VIEW_TITLES.cod = 'Liquidaciones COD'` con subtítulo, importar y renderizar `<CodSettlementsView token={session.token} role={session.user.role} branchId={activeBranchId} branchName={...} onUnauthorized={handleUnauthorized} />` en el bloque de vistas.

- [ ] **Step 3: Ajustar `PaymentsView.tsx`**

Cambiar `pendingBalance(shipment)` para COD:
```ts
if (shipment.paymentMode === 'COD') {
  const freight = Math.max(0, Number(shipment.totalBaseNio) - Number(shipment.paidBaseNio));
  const cod = Math.max(0, Number(shipment.codAmountNio) - Number(shipment.codCollectedNio));
  return freight + cod;
}
```
(mantener `max(0,totalBaseNio-paidBaseNio)` para no-COD). Mostrar fila/etiqueta `COD pendiente` cuando `paymentMode === 'COD'`; asegurar que seleccionar COD use el total pendiente y que el submit envíe ese monto. Agregar mensajes de error `COD_CREDIT_NOT_ALLOWED`, `COD_FULL_PAYMENT_REQUIRED` al mapa de errores si existe.

- [ ] **Step 4: Ajustar `DeliveriesView.tsx`**

En `CompleteStopModal`:
- Helper `dueForStop(stop)` = `Math.max(0, totalBaseNio - paidBaseNio) + Math.max(0, codAmountNio - codCollectedNio) + stop.deliveryFeeNio` para COD; para no-COD mantener `totalBaseNio` actual.
- Default `collected` usa `dueForStop(stop)`; al cambiar método, usar el mismo default salvo PREPAID_OR_CREDIT=`'0.00'`.
- Mostrar campos COD (`codAmountNio`, `codCollectedNio`) solo para COD.
- Mostrar error `COD_COLLECTION_MISMATCH` si backend lo devuelve.

- [ ] **Step 5: Verificar y commit**

Run: `cd frontend; npm test; npm run build`
Expected: PASS y build OK (sin errores nuevos de TypeScript).

```bash
git add frontend/src/views/CodSettlementsView.tsx frontend/src/App.tsx frontend/src/views/PaymentsView.tsx frontend/src/views/DeliveriesView.tsx
git commit -m "feat(cod): add COD settlements UI and COD collection defaults"
```

---

### Task 9: Verificación completa, migración y documentación QA

**Files:**
- Create: `docs/qa/cierre-fase2-cod-2026-12-20.md`
- Verify commands only; no production deploy in this task.

**Interfaces:**
- Consumes: all tasks 1–8.
- Produces: evidencia de suite completa, migración local 12 aplicada y documento QA de cierre T14B.

- [ ] **Step 1: Ejecutar verificación completa**

Run:
```powershell
$env:TEST_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:55432/paqueteria_erp_test'
cd backend; npx vitest run; npm run typecheck; npm run build
cd ..\frontend; npm test; npm run build
cd ..; node scripts/check-safe-tracked.mjs
cd backend; npx prisma validate; npx prisma migrate status
```
Expected: backend suite completa PASS (incluye tests nuevos), frontend PASS, builds OK, `Database schema is up to date!` con 12 migraciones, check-safe-tracked PASS.

- [ ] **Step 2: Escribir `docs/qa/cierre-fase2-cod-2026-12-20.md`**

Incluir alcance, cuentas y asientos, endpoints, reglas de recaudo mostrador/ruta, liquidación banco/caja, arqueo, resultados exactos de tests/build/migración, pendientes externos (DGI, PayrollRun, CPA/Legal) y riesgos menores. Sin secretos.

- [ ] **Step 3: Commit**

```bash
git add docs/qa/cierre-fase2-cod-2026-12-20.md
git commit -m "docs(cod): record phase 2 COD settlement verification"
```
