# CxP Formal (Proveedores, Submayor Multi-Vencimiento y Pagos) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implementar el submayor formal de cuentas por pagar con proveedores, cuotas multi-vencimiento, pagos parciales/totales con diferencial cambiario y antigüedad por cuota.

**Architecture:** `Supplier` existe; se agregan `PayableInstallment`, `PayablePayment` y `PayablePaymentAllocation`. El gasto pagado con `2101.01` exige proveedor, factura y cuotas, y crea `Payable` dentro de la misma transacción del asiento `EXPENSE`. Los pagos descuentan cuotas FIFO por vencimiento, registran `PAYABLE_PAYMENT` y llevan la diferencia cambiaria a `5301.01`/`4201.01`. El reporte `ap-aging` usa cuotas y conserva fallback para `Payable` legado sin cuotas.

**Tech Stack:** Node 22, TypeScript 5.9, Express 4, Prisma 6.19, PostgreSQL 16, Zod 3, React 19, Vite 8, Vitest, Supertest.

**Spec:** `docs/spec/REQUERIMIENTOS_TECNICOS_COMPLETOS.md` §4.5, §5 (cuentas `2101.01`, `4201.01`, `5301.01`, `1101.01/02`, `1102.01/02`), §5.1 matriz #6; `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` Fase 2 T15B.

## Global Constraints

- Backend: Node 22 + TypeScript + Express 4 + Prisma 6 + PostgreSQL 16 + Zod. Frontend: React 19 + Vite 8.
- Moneda funcional `NIO`; `Decimal(14,2)`; redondeo `ROUND_HALF_UP` con `roundHalfUp`/`toDecimal`.
- Todo evento financiero crea `JournalEntry` balanceado dentro de `prisma.$transaction`; asientos publicados son inmutables; período cerrado lo bloquea trigger SQL.
- Diferencial cambiario realizado en pagos USD: ganancia `4201.01`, pérdida `5301.01`.
- RBAC por sucursal; `CAJERO` solo opera caja (`1101.01`, `1101.02`) en pagos CxP; nunca confiar en filtros solo del frontend.
- Pagos en efectivo exigen `CashRegisterSession` `OPEN` de la misma sucursal y del cajero o `ADMIN`.
- No modificar lógica cerrada de gastos, pagos de clientes, arqueo ni asientos salvo lo indicado.
- Sin secretos en código, tests, docs ni logs.
- Trabajar en la rama `feat/fase2-cxp-formal` del worktree actual. Un commit por tarea.
- Base de prueba local: `TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55432/paqueteria_erp_test`.

## Review Focus

1. **Pago USD parcial en varias cuotas y centavos residuales:** una cuota saldada debe liberar exactamente su base histórica y el último pago debe dejar `saldo = 0.00`; cubrir con test de pago parcial + pago final en Task 5.
2. **Idempotencia y sobrepago concurrente:** misma `idempotencyKey` con mismo payload devuelve replay; con payload distinto da `409 IDEMPOTENCY_CONFLICT`; un pago mayor al saldo da `422 PAYMENT_EXCEEDS_BALANCE`; cubrir en Task 5.
3. **Efectivo en caja:** un pago CxP en efectivo reduce `expectedCashNio/Usd` y el arqueo cierra con saldo correcto; sesión cerrada, de otro cajero o de otra sucursal se rechaza; cubrir en Task 5.
4. **Payables legados sin cuotas:** `ap-aging` sigue mostrando el saldo por `dueDate` del `Payable` si no hay cuotas; cubrir en Task 6 con el test legado existente + uno nuevo.
5. **Rollback de gasto CxP inválido:** factura duplicada o cuotas inválidas no deben dejar `BusinessExpense` ni `JournalEntry` huérfanos; cubrir en Task 3.

---

### Task 1: Esquema Prisma y migración CxP

**Files:**
- Modify: `backend/prisma/schema.prisma`
- Create: `backend/prisma/migrations/20261219120000_cxp_formal/migration.sql`
- Generated: `backend/node_modules/@prisma/client` vía `prisma generate` (no commitear `node_modules`)

**Interfaces:**
- Consumes: modelos `Supplier`, `Payable`, `BusinessExpense`, `CashRegisterSession`, `Branch`, `User`.
- Produces:
  - `Payable.installments: PayableInstallment[]`, `Payable.payments: PayablePayment[]`, `Payable.businessExpense: BusinessExpense?`
  - `PayableInstallment { id, payableId, installmentNumber, dueDate, amountOriginal, amountBaseNio, paidOriginal, paidBaseNio, createdAt }`
  - `PayablePayment { id, payableId, branchId, cashSessionId?, idempotencyKey, paymentDate, paymentAcctCode, currency, exchangeRate, amountOriginal, amountBaseNio, principalBaseNio, fxGainBaseNio, fxLossBaseNio, reference?, journalEntryId?, createdById, createdAt, allocations }`
  - `PayablePaymentAllocation { id, paymentId, installmentId, amountOriginal, amountBaseNio }`
  - `BusinessExpense.payableId String? @unique` + relación `payable Payable? @relation(fields: [payableId], references: [id])`

- [ ] **Step 1: Editar `schema.prisma`**

Agregar a `Payable`:
```prisma
installments     PayableInstallment[]
payments         PayablePayment[]
businessExpense  BusinessExpense?
```

Agregar modelos:
```prisma
model PayableInstallment {
  id                String   @id @default(cuid())
  payableId         String
  payable           Payable  @relation(fields: [payableId], references: [id])
  installmentNumber Int
  dueDate           DateTime @db.Date
  amountOriginal    Decimal  @db.Decimal(14, 2)
  amountBaseNio     Decimal  @db.Decimal(14, 2)
  paidOriginal      Decimal  @default(0) @db.Decimal(14, 2)
  paidBaseNio       Decimal  @default(0) @db.Decimal(14, 2)
  createdAt         DateTime @default(now())

  allocations       PayablePaymentAllocation[]

  @@unique([payableId, installmentNumber])
  @@index([dueDate])
}

model PayablePayment {
  id                String   @id @default(cuid())
  payableId         String
  payable           Payable  @relation(fields: [payableId], references: [id])
  branchId          String
  branch            Branch   @relation(fields: [branchId], references: [id])
  cashSessionId     String?
  cashSession       CashRegisterSession? @relation(fields: [cashSessionId], references: [id])
  idempotencyKey    String   @unique
  paymentDate       DateTime @db.Date
  paymentAcctCode   String
  currency          Currency
  exchangeRate      Decimal  @db.Decimal(12, 4)
  amountOriginal    Decimal  @db.Decimal(14, 2)
  amountBaseNio     Decimal  @db.Decimal(14, 2)
  principalBaseNio  Decimal  @db.Decimal(14, 2)
  fxGainBaseNio     Decimal  @default(0) @db.Decimal(14, 2)
  fxLossBaseNio     Decimal  @default(0) @db.Decimal(14, 2)
  reference         String?
  journalEntryId    String?
  createdById       String
  createdBy         User     @relation("PayablePaymentCreatedBy", fields: [createdById], references: [id])
  createdAt         DateTime @default(now())

  allocations       PayablePaymentAllocation[]

  @@index([payableId])
  @@index([branchId])
  @@index([cashSessionId])
}

model PayablePaymentAllocation {
  id             String   @id @default(cuid())
  paymentId      String
  payment        PayablePayment @relation(fields: [paymentId], references: [id])
  installmentId  String
  installment    PayableInstallment @relation(fields: [installmentId], references: [id])
  amountOriginal Decimal  @db.Decimal(14, 2)
  amountBaseNio  Decimal  @db.Decimal(14, 2)

  @@index([paymentId])
  @@index([installmentId])
}
```

Agregar relaciones inversas:
- `Branch`: `payablePayments PayablePayment[]`
- `CashRegisterSession`: `payablePayments PayablePayment[]`
- `User`: `payablePaymentsCreated PayablePayment[] @relation("PayablePaymentCreatedBy")`
- `BusinessExpense`: `payableId String? @unique`, `payable Payable? @relation(fields: [payableId], references: [id])`

- [ ] **Step 2: Crear migración SQL manual**

`backend/prisma/migrations/20261219120000_cxp_formal/migration.sql` debe:
1. Crear tablas `"PayableInstallment"`, `"PayablePayment"`, `"PayablePaymentAllocation"` con columnas, defaults, PKs, FKs e índices anteriores.
2. Agregar `"payableId" TEXT` a `"BusinessExpense"`, índice único `"BusinessExpense_payableId_key"` y FK a `"Payable"("id") ON DELETE SET NULL ON UPDATE CASCADE`.
3. Backfill de un `PayableInstallment` por cada `Payable` existente:
```sql
INSERT INTO "PayableInstallment" (
  "id", "payableId", "installmentNumber", "dueDate",
  "amountOriginal", "amountBaseNio", "paidOriginal", "paidBaseNio"
)
SELECT
  gen_random_uuid()::text, p."id", 1, p."dueDate",
  p."totalOriginal", p."totalBaseNio",
  CASE WHEN p."currency" = 'NIO' THEN p."paidBaseNio"
       ELSE ROUND(p."paidBaseNio" / NULLIF(p."exchangeRate", 0), 2) END,
  p."paidBaseNio"
FROM "Payable" p;
```

- [ ] **Step 3: Generar cliente y aplicar migración a BD de prueba**

Run:
```powershell
cd backend
npx prisma validate
npx prisma generate
$env:DATABASE_URL=$env:TEST_DATABASE_URL; npx prisma migrate deploy
```
Expected: schema válido, cliente generado, migración `20261219120000_cxp_formal` aplicada sin error.

- [ ] **Step 4: Commit**

```bash
git add backend/prisma/schema.prisma backend/prisma/migrations/20261219120000_cxp_formal/migration.sql
git commit -m "feat(cxp): add payable installments and payments schema"
```

---

### Task 2: Proveedores (servicio, rutas y montaje)

**Files:**
- Create: `backend/src/services/supplier.service.ts`
- Create: `backend/src/routes/payable.routes.ts` (exporta `createSupplierRouter` y, en Task 4, `createPayableRouter`)
- Modify: `backend/src/app.ts`
- Test: `backend/tests/db/supplier-routes.test.ts`

**Interfaces:**
- Consumes: `PrismaClient`, `AuthContext`, `HttpError`, `writeAuditLog`.
- Produces:
  - `createSupplier(prisma, input: CreateSupplierInput, actor, ipAddress?)`
  - `updateSupplier(prisma, id, input: UpdateSupplierInput, actor, ipAddress?)`
  - `listSuppliers(prisma, query: { q?: string })`
  - `serializeSupplier(supplier)`
  - `createSupplierRouter(deps: AppLocals): Router` montado en `/api/v1/suppliers`

- [ ] **Step 1: Escribir test fallido `supplier-routes.test.ts`**

Usar patrón de `backend/tests/db/expense-routes.test.ts`: `createApp({prisma, jwtSecret: SECRET})`, usuarios únicos por sufijo (`makeUser('ADMIN'|'CONTADOR'|'CAJERO')`), `signAccessToken`, limpieza con `session_replication_role = 'replica'` borrando primero allocations/payments/installments/payables/suppliers antes de usuarios y sucursales. Casos:
```ts
it('crea, normaliza y lista proveedores', async () => {
  // POST /api/v1/suppliers { code: ' prov1 ', name: 'Proveedor Uno', rucOrEin: 'J0310000000000', currency: 'USD', phone: '88881111' } -> 201
  // body.supplier: code === 'PROV1', currency === 'USD'
  // GET /api/v1/suppliers?q=PROV -> 200, contiene PROV1
});
it('rechaza codigo duplicado, rol CAJERO y moneda invalida', async () => {
  // segundo POST mismo code (aunque distinto case) -> 409 { error: 'SUPPLIER_CODE_EXISTS' }
  // POST con CAJERO -> 403
  // POST currency 'EUR' -> 400 { error: 'VALIDATION_ERROR' }
});
it('actualiza proveedor y registra auditoria', async () => {
  // PATCH /api/v1/suppliers/:id { name: 'Proveedor Editado', phone: '22220000' } -> 200
  // auditLog SUPPLIER_UPDATED existe para el id
});
it('CAJERO puede listar proveedores', async () => {
  // GET /api/v1/suppliers con CAJERO -> 200
});
```

- [ ] **Step 2: Ejecutar y ver fallo**

Run: `cd backend; npx vitest run tests/db/supplier-routes.test.ts`
Expected: FAIL (ruta 404 / archivo no existe).

- [ ] **Step 3: Implementar `supplier.service.ts`**

Reglas:
- `code`: trim, uppercase, 2..20; `name`: 1..120; `rucOrEin?`: max 30; `phone?`: max 30; `currency`: enum `NIO|USD` default `USD`.
- `create`: `prisma.supplier.create`; capturar `P2002` (`target` code) → `HttpError(409, 'SUPPLIER_CODE_EXISTS')`. Audit `SUPPLIER_CREATED` metadata `{ code, name, currency }`.
- `update`: buscar por id → `404 SUPPLIER_NOT_FOUND`; actualizar solo campos presentes (`name`, `rucOrEin`, `currency`, `phone`); audit `SUPPLIER_UPDATED` metadata campos cambiados.
- `list`: `where` con `q` opcional `OR: [{ code: { contains: q, mode: 'insensitive' } }, { name: { contains: q, mode: 'insensitive' } }]`, `orderBy: [{ name: 'asc' }, { code: 'asc' }]`, `take: 200`; devolver `{ suppliers: rows.map(serializeSupplier) }`.
- `serializeSupplier`: `{ id, code, name, rucOrEin, currency, phone, createdAt: createdAt.toISOString() }`.

Rutas en `payable.routes.ts`:
- Zod estricto para create/update; `parseBody` para body y para query.
- `router.use(requireAuth(deps.prisma, deps.jwtSecret ?? ''))`.
- `GET /` con `requireRole('ADMIN','CONTADOR','CAJERO')`; `POST /` y `PATCH /:id` con `requireRole('ADMIN','CONTADOR')`.
- Montar en `app.ts` dentro de `if (locals.jwtSecret)`: `app.use('/api/v1/suppliers', createSupplierRouter(locals));`.

- [ ] **Step 4: Verificar test y typecheck**

Run: `cd backend; npx vitest run tests/db/supplier-routes.test.ts; npm run typecheck`
Expected: PASS; typecheck sin errores.

- [ ] **Step 5: Commit**

```bash
git add backend/src/services/supplier.service.ts backend/src/routes/payable.routes.ts backend/src/app.ts backend/tests/db/supplier-routes.test.ts
git commit -m "feat(cxp): add supplier management endpoints"
```

---

### Task 3: Gasto CxP crea `Payable` + cuotas en la misma transacción

**Files:**
- Create: `backend/src/services/payment-accounts.ts`
- Modify: `backend/src/services/expense.service.ts`
- Modify: `backend/src/routes/expense.routes.ts`
- Test: `backend/tests/db/expense-routes.test.ts`

**Interfaces:**
- Consumes: modelos de Task 1.
- Produces:
  - `PAYMENT_ACCOUNTS` exportado desde `payment-accounts.ts`: `Record<string, { currency: Currency | null; cash: boolean }>` con las 5 cuentas actuales.
  - `CreateExpenseInput.payable?: { supplierId: string; invoiceNumber: string; installments: Array<{ dueDate: string; amountOriginal: string }> }`
  - `serializeExpense` agrega `payableId: string | null`.
  - Códigos de error nuevos: `PAYABLE_DETAILS_REQUIRED`, `PAYABLE_NOT_APPLICABLE`, `SUPPLIER_NOT_FOUND`, `PAYABLE_DUPLICATE_INVOICE`, `INSTALLMENT_SUM_MISMATCH`, `INVALID_INSTALLMENT_DUE_DATE`.

- [ ] **Step 1: Agregar tests fallidos a `expense-routes.test.ts`**

Reutilizar helpers `makeBranch`, `makeUser`, `openSession`, `cleanup`; ampliar `created` y `cleanup` para borrar allocations/payments/installments/payables/suppliers y registrar `supplierIds`. Casos:
```ts
it('crea gasto CxP con proveedor, factura y cuotas en una transaccion', async () => {
  // POST /api/v1/expenses con paymentAcctCode '2101.01', currency 'USD', amountOriginal '100.00', expenseDate '2026-12-10'
  // payable: { supplierId, invoiceNumber: 'FAC-100', installments: [
  //   { dueDate: '2027-01-10', amountOriginal: '60.00' },
  //   { dueDate: '2027-02-10', amountOriginal: '40.00' } ] } -> 201
  // expense.payableId existe
  // prisma.payable: totalOriginal '100.00', paidBaseNio '0.00', dueDate 2027-01-10, journalEntryId === response.journalEntryId
  // 2 PayableInstallment; suma amountBaseNio === payable.totalBaseNio
  // JournalEntry EXPENSE: debito cuenta gasto === totalBaseNio, credito 2101.01 === totalBaseNio, balanceado
});
it('rechaza gasto CxP sin datos de payable o con datos en pago no CxP', async () => {
  // 2101.01 sin payable -> 422 { error: 'PAYABLE_DETAILS_REQUIRED' }
  // 1101.01 con payable -> 422 { error: 'PAYABLE_NOT_APPLICABLE' }
});
it('valida proveedor, suma de cuotas, fechas y factura duplicada sin dejar residuos', async () => {
  // supplier inexistente -> 404 SUPPLIER_NOT_FOUND
  // cuotas 60+30 != 100 -> 422 INSTALLMENT_SUM_MISMATCH
  // dueDate '2026-12-01' < expenseDate '2026-12-10' -> 422 INVALID_INSTALLMENT_DUE_DATE
  // segunda factura con mismo supplierId+invoiceNumber -> 409 PAYABLE_DUPLICATE_INVOICE
  // tras errores: no existe BusinessExpense con esa descripcion ni JournalEntry EXPENSE extra
});
```
Nota: en el test de factura duplicada la primera factura se crea correctamente; contar `businessExpense`/`journalEntry` antes y después del segundo POST fallido para verificar rollback.

- [ ] **Step 2: Ejecutar y ver fallo**

Run: `cd backend; npx vitest run tests/db/expense-routes.test.ts`
Expected: FAIL en nuevos casos.

- [ ] **Step 3: Implementar**

- Crear `payment-accounts.ts` y reemplazar constante local en `expense.service.ts` por import (sin cambiar comportamiento).
- En `expense.routes.ts`, extender `createSchema`:
```ts
payable: z.object({
  supplierId: z.string().trim().min(1).max(64),
  invoiceNumber: z.string().trim().min(1).max(60),
  installments: z.array(z.object({
    dueDate: z.string().trim().refine(isDateOnlyString, 'invalid date'),
    amountOriginal: moneyField,
  }).strict()).min(1).max(24),
}).strict().optional(),
```
- En `createExpense`:
  - Si `paymentAcctCode === '2101.01'` y no hay `input.payable` → `422 PAYABLE_DETAILS_REQUIRED`; si no es `2101.01` y hay `input.payable` → `422 PAYABLE_NOT_APPLICABLE`.
  - Dentro de la transacción después de calcular `amountBaseNio` y antes de crear el gasto (o después de validar cuentas): validar `supplierId` existe (`404 SUPPLIER_NOT_FOUND`), fechas de cuotas `>= expenseDate` (`422 INVALID_INSTALLMENT_DUE_DATE`), suma de `roundHalfUp(amountOriginal)` exactamente igual a `amountOriginal` del gasto (`422 INSTALLMENT_SUM_MISMATCH`).
  - Tras crear gasto y asiento, si es CxP: crear `Payable` con `branchId`, `supplierId`, `invoiceNumber` trim, `currency`, `exchangeRate: rate.toFixed(4)`, `totalOriginal: amountOriginal.toFixed(2)`, `totalBaseNio: amountBaseNio.toFixed(2)`, `paidBaseNio: '0.00'`, `dueDate: earliest dueDate`, `journalEntryId: entry.id`. Capturar `P2002` → `HttpError(409, 'PAYABLE_DUPLICATE_INVOICE')` (el throw revierte toda la transacción).
  - Calcular base por cuota con `roundHalfUp`; la última cuota usa `amountBaseNio - sum(previas)` para absorber redondeo. Crear `payableInstallment.createMany` con `installmentNumber: index + 1`.
  - Actualizar `BusinessExpense` con `journalEntryId` y `payableId` en un solo `update`.
  - Audit `EXPENSE_CREATED` agrega `payableId`, `supplierId`, `invoiceNumber` cuando aplique.
- `listExpenses` sin cambios; `serializeExpense` incluye `payableId: expense.payableId ?? null` y tipo `ExpenseWithSession` agrega `payableId: string | null`.

- [ ] **Step 4: Verificar**

Run: `cd backend; npx vitest run tests/db/expense-routes.test.ts; npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/services/payment-accounts.ts backend/src/services/expense.service.ts backend/src/routes/expense.routes.ts backend/tests/db/expense-routes.test.ts
git commit -m "feat(cxp): create payable installments from accounts payable expenses"
```

---

### Task 4: Listado y detalle de CxP

**Files:**
- Create: `backend/src/services/payable.service.ts`
- Modify: `backend/src/routes/payable.routes.ts`
- Modify: `backend/src/app.ts`
- Test: `backend/tests/db/payable-routes.test.ts`

**Interfaces:**
- Consumes: modelos Task 1, `serializeSupplier`, `payment-accounts.ts`.
- Produces:
  - `serializePayable(payable)` → `{ id, supplierId, supplierName, branchId, invoiceNumber, currency, exchangeRate, totalOriginal, totalBaseNio, paidBaseNio, balanceBaseNio, status, dueDate, nextDueDate, journalEntryId, createdAt, installments: [{ id, installmentNumber, dueDate, amountOriginal, amountBaseNio, paidOriginal, paidBaseNio, balanceBaseNio }] }`
  - `listPayables(prisma, actor, query)` con `{ branchId?, supplierId?, status?: 'OPEN'|'PAID'|'ALL', page, limit }`
  - `getPayable(prisma, actor, id)` con payments serializados
  - `createPayableRouter(deps): Router` montado en `/api/v1/payables`
  - `serializePayablePayment(payment)` reutilizable en Task 5

- [ ] **Step 1: Test fallido `payable-routes.test.ts`**

Usar patrón de limpieza de Task 2/3. Crear datos vía `POST /api/v1/expenses` con `2101.01` y proveedor, o directo Prisma cuando conviene. Casos:
```ts
it('lista payables abiertos con cuotas y saldos', async () => {
  // gasto CxP NIO 100 con cuotas 60 (2027-01-10) y 40 (2027-02-10)
  // GET /api/v1/payables?branchId=...&status=OPEN -> 200, 1 item, status 'OPEN', balanceBaseNio '100.00', 2 installments
  // GET /api/v1/payables?branchId=...&status=PAID -> 200, rows vacio
});
it('filtra por sucursal y proveedor y devuelve detalle', async () => {
  // CONTADOR de otra sucursal -> 403 BRANCH_FORBIDDEN al pedir branch ajeno
  // ADMIN sin branchId ve payables de ambas sucursales; con supplierId filtra
  // GET /api/v1/payables/:id -> 200 con installments y payments []
  // GET id inexistente -> 404 PAYABLE_NOT_FOUND
});
```
En cleanup asegurar borrar `payablePaymentAllocation`, `payablePayment`, `payableInstallment` antes de `payable`, `businessExpense`, `journalLine/journalEntry`, `supplier`, `session`, `user`, `branch`.

- [ ] **Step 2: Ejecutar y ver fallo**

Run: `cd backend; npx vitest run tests/db/payable-routes.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implementar `payable.service.ts` (listado/detalle) y rutas**

Reglas:
- `resolvePayableBranchFilter(actor, query.branchId)`: copiar patrón de `listExpenses`: si `query.branchId` y actor no ADMIN y no está en `actor.branchIds` → `403 BRANCH_FORBIDDEN`; default `actor.branchId` para no ADMIN; ADMIN sin filtro ve todos. `getPayable` también valida sucursal del payable (`BRANCH_FORBIDDEN`).
- `listPayables`: incluir `supplier`, `installments` ordenadas por `dueDate asc, installmentNumber asc`, `payments` ordenados por `createdAt desc` (o solo count). Fetch filtrado por sucursal/proveedor; calcular `balanceBaseNio = roundHalfUp(totalBaseNio - paidBaseNio)`; `status = balanceBaseNio <= 0 ? 'PAID' : paidBaseNio > 0 ? 'PARTIAL' : 'OPEN'`; filtrar `status` (`OPEN` incluye OPEN+PARTIAL) en memoria; paginar y devolver `{ payables, pagination }`. Payable legado sin cuotas: `status` según `paidBaseNio`, `nextDueDate = dueDate`, `installments: []`.
- `serializePayable`: `nextDueDate` = primera cuota con `amountBaseNio > paidBaseNio` o `dueDate` del payable si no quedan/no hay cuotas; `balanceBaseNio = totalBaseNio - paidBaseNio`.
- Detalle incluye `payments` serializados por `serializePayablePayment`.
- Rutas: `GET /` y `GET /:id` `requireRole('ADMIN','CONTADOR','CAJERO')`; query Zod estricto (`branchId?`, `supplierId?`, `status` default `'OPEN'`, `page` 1, `limit` max 100). Montar `app.use('/api/v1/payables', createPayableRouter(locals));`.

- [ ] **Step 4: Verificar**

Run: `cd backend; npx vitest run tests/db/payable-routes.test.ts tests/db/supplier-routes.test.ts; npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/services/payable.service.ts backend/src/routes/payable.routes.ts backend/src/app.ts backend/tests/db/payable-routes.test.ts
git commit -m "feat(cxp): add payable subledger listing and detail endpoints"
```

---

### Task 5: Pagos CxP con FIFO, FX realizado y descuento de caja

**Files:**
- Modify: `backend/src/services/payable.service.ts`
- Modify: `backend/src/routes/payable.routes.ts`
- Modify: `backend/src/services/cash-session.service.ts`
- Test: `backend/tests/db/payable-routes.test.ts`
- Test: `backend/tests/db/cash-session-routes.test.ts` (o dentro de `payable-routes.test.ts` si se prefiere un solo cleanup de CxP)

**Interfaces:**
- Consumes: modelos Task 1, `PAYMENT_ACCOUNTS`, `resolveExchangeRate`, `dateOnlyToUtcDate`, `formatDateOnly`, `postJournalEntryInTransaction`, `writeAuditLog`.
- Produces:
  - `createPayablePayment(prisma, payableId, input, actor, ipAddress?)` → `{ payment, replayed: boolean }`
  - `POST /api/v1/payables/:id/payments` body estricto: `{ idempotencyKey: uuid, paymentDate: dateOnly, paymentAcctCode: enum['1101.01','1101.02','1102.01','1102.02'], cashSessionId?: string|null, amountOriginal: moneyField, reference?: string|null }`
  - `serializePayablePayment` con `{ id, payableId, branchId, cashSessionId, idempotencyKey, paymentDate, paymentAcctCode, currency, exchangeRate, amountOriginal, amountBaseNio, principalBaseNio, fxGainBaseNio, fxLossBaseNio, reference, journalEntryId, createdById, createdAt, allocations: [{ id, installmentId, installmentNumber, amountOriginal, amountBaseNio }] }`
  - `computeExpectedCash` resta `PayablePayment` en cuentas `1101.01/1101.02`.

- [ ] **Step 1: Tests fallidos en `payable-routes.test.ts`**

Casos y asserts:
```ts
it('paga CxP NIO en cuotas FIFO y permite pago parcial', async () => {
  // payable 100, cuotas 60 (2027-01-10) y 40 (2027-02-10)
  // POST pago 70 con '1102.01' banco, sin cashSessionId -> 201
  // payment: amountOriginal '70.00', principalBaseNio '70.00', fxGainBaseNio '0.00', fxLossBaseNio '0.00'
  // allocations: 1 cuota 60 y 2da cuota 10
  // payable.paidBaseNio '70.00'; cuota1 saldo 0; cuota2 saldo 30
  // JournalEntry PAYABLE_PAYMENT: Dr 2101.01 70, Cr 1102.01 70, balanceado
  // GET payables?status=OPEN: status PARTIAL, balanceBaseNio '30.00'
  // pago 30 restante -> 200/201; payable PAID; balance '0.00'
});
it('paga USD CxP con diferencia cambiaria ganancia o perdida', async () => {
  // tasa histórica gasto 36.0000 (ExchangeRate del día del gasto), tasa actual 37.0000 para pago
  // gasto USD 100 -> totalBaseNio 3600.00
  // pago USD 100 desde 1102.02 (banco USD) -> 201
  // exchangeRate '37.0000', amountBaseNio '3700.00', principalBaseNio '3600.00', fxLossBaseNio '100.00', fxGainBaseNio '0.00'
  // asiento: Dr 2101.01 3600, Dr 5301.01 100, Cr 1102.02 3700
  // segundo payable USD 100 @ histórico 36.0000 pagado con tasa actual 35.0000 -> fxGainBaseNio '100.00', Cr 4201.01 100, Cr 1102.02 3500, Dr 2101.01 3600
});
it('reintenta idempotentemente y rechaza conflicto o sobrepago', async () => {
  // misma key + mismo payload -> 200, replayed true, mismo id, sin segundo asiento
  // misma key + distinto monto -> 409 IDEMPOTENCY_CONFLICT
  // monto > saldo -> 422 PAYMENT_EXCEEDS_BALANCE
  // factura con cuotas 33.33+33.33+33.34 USD @ tasa 36.5000: pagar 33.33 -> saldo; pagar 66.67 final deja paidBaseNio === totalBaseNio
});
it('valida caja, sucursal, rol y cuenta en pago CxP', async () => {
  // pago con 1101.01 sin cashSessionId -> 422 CASH_SESSION_REQUIRED
  // sesión CLOSED -> 409 CASH_SESSION_CLOSED
  // sesión de otro usuario no ADMIN -> 403 CASH_SESSION_FORBIDDEN
  // sesión de otra sucursal -> 422 CASH_SESSION_BRANCH_MISMATCH
  // CAJERO con 1102.01 -> 403 FORBIDDEN_ACCOUNT; CAJERO con 1101.01 y su sesión -> 201
  // cuenta USD para payable NIO o viceversa -> 422 PAYMENT_CURRENCY_MISMATCH
  // actor CONTADOR de otra sucursal -> 403 BRANCH_FORBIDDEN
});
it('descuenta pago CxP en efectivo del efectivo esperado y cierre de caja', async () => {
  // abrir sesión con 100 NIO; pagar CxP NIO 40 en 1101.01 con cashSessionId
  // GET /api/v1/cash-sessions/current o cierre con counted 60 -> expectedCashNio '60.00', varianceNio '0.00'
  // caso USD: sesión 100 USD, pago USD 20 -> expectedCashUsd '80.00'
});
```

- [ ] **Step 2: Ejecutar y ver fallo**

Run: `cd backend; npx vitest run tests/db/payable-routes.test.ts`
Expected: FAIL en pagos.

- [ ] **Step 3: Implementar `createPayablePayment`**

Dentro de `prisma.$transaction`:
1. Advisory locks: `payable-payment:${idempotencyKey}`, luego `payable:${payableId}`.
2. Replay: buscar `payablePayment` por `idempotencyKey` con `allocations` y `payable.supplier`; si existe, validar sucursal del actor y comparar payload canónico `{ payableId, paymentDate, paymentAcctCode, cashSessionId, amountOriginal, reference }`; distinto → `409 IDEMPOTENCY_CONFLICT`; igual → `{ payment: existing, replayed: true }`.
3. Validar `paymentDate` date-only; cuenta en `PAYMENT_ACCOUNTS` y no `2101.01` (`422 INVALID_PAYMENT_ACCOUNT`); si actor `CAJERO` y cuenta no cash → `403 FORBIDDEN_ACCOUNT`.
4. Buscar payable con `supplier`, `installments` (`dueDate asc, installmentNumber asc`); no existe → `404 PAYABLE_NOT_FOUND`; sin `branchId` → `422 PAYABLE_BRANCH_REQUIRED`; validar acceso del actor a sucursal (`403 BRANCH_FORBIDDEN`); sucursal activa (`422 BRANCH_INACTIVE`); payable con `installments.length === 0` → `422 PAYABLE_WITHOUT_INSTALLMENTS`.
5. Moneda: `account.currency === payable.currency` o `422 PAYMENT_CURRENCY_MISMATCH`.
6. Caja: si cuenta cash, exigir `cashSessionId` (`422 CASH_SESSION_REQUIRED`) y validar igual que `expense.service.ts`: lock `cash-session:${id}`, existe `404 CASH_SESSION_NOT_FOUND`, `OPEN` `409 CASH_SESSION_CLOSED`, owner/ADMIN `403 CASH_SESSION_FORBIDDEN`, sucursal coincide con payable `422 CASH_SESSION_BRANCH_MISMATCH`. Si cuenta no cash y viene `cashSessionId` → `422 CASH_SESSION_NOT_APPLICABLE`.
7. Monto: `amountOriginal = roundHalfUp(input.amountOriginal)` > 0 (`422 INVALID_PAYMENT_AMOUNT`); saldo original pendiente = suma `(installment.amountOriginal - paidOriginal)`; si monto > saldo → `422 PAYMENT_EXCEEDS_BALANCE`.
8. Tasa: `NIO` → `1.0000`; `USD` → `resolveExchangeRate(tx, input.paymentDate)` y `toDecimal(resolved.exchangeRate.officialRate)`. Costo caja `amountBaseNio = roundHalfUp(amountOriginal.mul(rate))`; NIO da igual al monto.
9. Asignación FIFO sobre cuotas con saldo:
   - `allocOrig = min(remainingAmount, remOrig)`.
   - `allocBase = allocOrig.eq(remOrig) ? remBase : roundHalfUp(allocOrig.mul(toDecimal(payable.exchangeRate)))`; limitar a `remBase` por redondeo (`min`).
   - Acumular `principalBaseNio`; actualizar cuota `paidOriginal += allocOrig`, `paidBaseNio += allocBase`; decrementar remaining.
10. FX: `diff = amountBaseNio - principalBaseNio`; `diff > 0` → `fxLoss = diff`; `diff < 0` → `fxGain = diff.abs()`.
11. Crear `PayablePayment` con allocations anidadas y `paymentDate: dateOnlyToUtcDate(input.paymentDate)`; actualizar `Payable.paidBaseNio` incrementando `principalBaseNio`; validar que no supere `totalBaseNio` (guardia defensiva).
12. Asiento `PAYABLE_PAYMENT` sourceId payment.id, `entryDate: input.paymentDate`, líneas:
    - Débito `2101.01` por `principalBaseNio` (NIO, tasa 1, memo `Pago CxP factura ${invoiceNumber}`).
    - Crédito cuenta pago por `amountBaseNio` con moneda/original/tasa del pago.
    - Si `fxLoss > 0`: débito `5301.01` por pérdida.
    - Si `fxGain > 0`: crédito `4201.01` por ganancia.
    Actualizar `payment.journalEntryId`.
13. Audit `PAYABLE_PAYMENT_CREATED` con `{ payableId, supplierId, invoiceNumber, paymentAcctCode, amountOriginal, principalBaseNio, fxGainBaseNio, fxLossBaseNio, journalEntryId }`.
14. Devolver `{ payment, replayed: false }`; ruta responde `result.replayed ? 200 : 201` con `{ payment: serializePayablePayment(...), replayed }`.

- [ ] **Step 4: Modificar `computeExpectedCash`**

En `cash-session.service.ts`, agregar consulta:
```ts
const payablePayments = await tx.payablePayment.findMany({
  where: { cashSessionId: session.id },
  select: { paymentAcctCode: true, currency: true, amountOriginal: true },
});
```
Restar `amountOriginal` de `nio` cuando `paymentAcctCode === '1101.01' && currency === 'NIO'` y de `usd` cuando `'1101.02' && 'USD'`. No tocar otras fórmulas.

- [ ] **Step 5: Ruta de pago**

En `payable.routes.ts`: `router.post('/:id/payments', requireRole('ADMIN','CONTADOR','CAJERO'), ...)` con Zod estricto, `moneyField` con refine > 0, UUID idempotencyKey, `paymentDate` dateOnly, `paymentAcctCode` enum, `cashSessionId` nullish, `reference` max 80 nullish. `parseBody`. Pasar `req.auth`, `req.ip`.

- [ ] **Step 6: Verificar suite CxP y caja**

Run: `cd backend; npx vitest run tests/db/payable-routes.test.ts tests/db/expense-routes.test.ts tests/db/cash-session-routes.test.ts tests/db/reports-routes.test.ts; npm run typecheck`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add backend/src/services/payable.service.ts backend/src/routes/payable.routes.ts backend/src/services/cash-session.service.ts backend/tests/db/payable-routes.test.ts
git commit -m "feat(cxp): add payable payments with fx gain loss and cash session deduction"
```

---

### Task 6: Antigüedad de CxP por cuotas

**Files:**
- Modify: `backend/src/services/reports.service.ts`
- Test: `backend/tests/db/reports-routes.test.ts`

**Interfaces:**
- Consumes: `PayableInstallment`.
- Produces: `getApAging` devuelve una fila por cuota con saldo > 0; agrega campos opcionales `payableId`, `installmentNumber` a filas de cuota. Filas legadas conservan `id = payable.id`.

- [ ] **Step 1: Agregar test fallido en `reports-routes.test.ts`**

```ts
it('agrupa cuotas CxP por vencimiento y excluye cuotas pagadas', async () => {
  // supplier + payable NIO 100 con installments:
  //  cuota1 due 2096-03-05 amountBase 50 paidBase 50 (pagada)
  //  cuota2 due 2096-03-05 amountBase 30 paidBase 0 (CURRENT al asOf 2096-03-10)
  //  cuota3 due 2096-01-24 amountBase 20 paidBase 10 (DAYS_31_60 saldo 10)
  // payable: totalBaseNio 100, paidBaseNio 60, dueDate 2096-01-24
  // GET /api/v1/reports/ap-aging?branchId=...&asOf=2096-03-10
  // rows.length === 2; fila cuota2 bucket CURRENT balance '30.00'; fila cuota3 bucket DAYS_31_60 balance '10.00'
  // totals { CURRENT: '30.00', DAYS_31_60: '10.00', total: '40.00' }
});
```
El test legado existente (Payable sin cuotas) debe seguir pasando sin cambios.

- [ ] **Step 2: Ejecutar y ver fallo**

Run: `cd backend; npx vitest run tests/db/reports-routes.test.ts`
Expected: nuevo test FAIL; legado PASS.

- [ ] **Step 3: Implementar en `getApAging`**

Cambiar `include` para traer `supplier` e `installments: { orderBy: [{ dueDate: 'asc' }, { installmentNumber: 'asc' }] }`. Para cada payable:
- Si `payable.installments.length > 0`: iterar cuotas; `balance = amountBaseNio - paidBaseNio`; si `> 0`, bucket por `installment.dueDate`; push `{ id: installment.id, payableId: payable.id, installmentNumber, supplierName, invoiceNumber, currency, dueDate, daysOverdue, bucket, balanceNio }`; acumular total.
- Si no hay cuotas: conservar lógica actual con `payable.dueDate` y `totalBaseNio - paidBaseNio`; push fila sin campos extra.
Mantener orden por vencimiento (ordenar filas resultantes por `dueDate asc, payableId asc, installmentNumber asc`) y `serializeAgingTotals`.

- [ ] **Step 4: Verificar**

Run: `cd backend; npx vitest run tests/db/reports-routes.test.ts; npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/services/reports.service.ts backend/tests/db/reports-routes.test.ts
git commit -m "feat(cxp): age payables by installment due dates"
```

---

### Task 7: Cliente API frontend (tipos y métodos)

**Files:**
- Modify: `frontend/src/api.ts`
- Test: `frontend/src/api.test.ts`

**Interfaces:**
- Consumes: endpoints Tasks 2, 4, 5 y `CreateExpenseInput.payable`.
- Produces:
  - Tipos `Supplier`, `CreateSupplierInput`, `UpdateSupplierInput`, `PayableInstallment`, `Payable`, `PayablePayment`, `PayablePaymentAllocation`, `CreatePayablePaymentInput`, `PayableListQuery`.
  - `Expense.payableId: string | null`; `CreateExpenseInput.payable?: { supplierId: string; invoiceNumber: string; installments: Array<{ dueDate: string; amountOriginal: string }> }`.
  - `ApAgingRow` agrega `payableId?: string; installmentNumber?: number;`.
  - `api.listSuppliers(token, q?)`, `api.createSupplier(token, input)`, `api.updateSupplier(token, id, input)`, `api.listPayables(token, query?)`, `api.getPayable(token, id)`, `api.createPayablePayment(token, payableId, input)`.

- [ ] **Step 1: Agregar tests fallidos en `api.test.ts`**

Seguir patrón existente de mock de `fetch`. Casos:
```ts
it('lista y crea proveedores con la ruta correcta', async () => {
  // api.listSuppliers('token-123', 'PROV') -> GET /api/v1/suppliers?q=PROV con Authorization
  // api.createSupplier('token-123', { code:'P1', name:'Proveedor', currency:'USD' }) -> POST /api/v1/suppliers body exacto
});
it('lista payables, obtiene detalle y registra pago', async () => {
  // api.listPayables('token-123', { branchId:'b1', status:'OPEN', page:1, limit:50 }) -> GET /api/v1/payables?branchId=b1&status=OPEN&page=1&limit=50
  // api.getPayable('token-123', 'pay/1') -> GET /api/v1/payables/pay%2F1
  // api.createPayablePayment('token-123', 'p1', { idempotencyKey:'uuid', paymentDate:'2026-12-19', paymentAcctCode:'1101.01', cashSessionId:'s1', amountOriginal:'10.00' }) -> POST /api/v1/payables/p1/payments
});
it('envia datos de payable al crear gasto CxP', async () => {
  // api.createExpense incluye payable { supplierId, invoiceNumber, installments } en JSON
});
```

- [ ] **Step 2: Ejecutar y ver fallo**

Run: `cd frontend; npx vitest run src/api.test.ts`
Expected: FAIL (tipos/métodos/rutas no existen).

- [ ] **Step 3: Implementar en `api.ts`**

Agregar tipos y métodos usando helpers `request`/`post`/`patch` existentes y codificación `encodeURIComponent` en ids. `listSuppliers`: construir `?q=` solo si `q` no vacío. `listPayables`: construir query string omitiendo `undefined`/vacío (reutilizar patrón de `reportQueryString` o helper local). `createPayablePayment`: `post('/api/v1/payables/${encodeURIComponent(payableId)}/payments', token, input)`. Exportar métodos dentro del objeto `api`.

- [ ] **Step 4: Verificar**

Run: `cd frontend; npx vitest run src/api.test.ts; npm run build`
Expected: PASS; build/tsc sin errores.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/api.ts frontend/src/api.test.ts
git commit -m "feat(cxp): add supplier and payable api client methods"
```

---

### Task 8: UI de CxP, proveedores y pagos

**Files:**
- Create: `frontend/src/views/ExpensesCxp.tsx`
- Modify: `frontend/src/views/ExpensesView.tsx`
- Test: `frontend/src/api.test.ts` (si se agrega algún helper puro exportado) y `npm run build`

**Interfaces:**
- Consumes: `Supplier`, `Payable`, `PayablePayment`, `CreateSupplierInput`, `CreatePayablePaymentInput`, `api`.
- Produces:
  - `PayablesPanel({ token, role, branchId, onUnauthorized, onError, onNotice })`
  - `SuppliersPanel({ token, role, onUnauthorized, onError, onNotice })`
  - `SupplierFormModal` y `PayablePaymentModal` dentro de `ExpensesCxp.tsx`.
  - `ExpensesView` tabs `'expenses' | 'overages' | 'receivables' | 'payables' | 'suppliers'`; tabs `payables`/`suppliers` visibles solo para `canHandle` (`ADMIN`/`CONTADOR`).

- [ ] **Step 1: Implementar `ExpensesCxp.tsx`**

`SuppliersPanel`:
- Carga `api.listSuppliers(token)`; tabla con código, nombre, RUC/EIN, moneda, teléfono; botón "Nuevo proveedor" y "Editar" por fila; modal con campos `code` (solo alta), `name`, `rucOrEin`, `currency` (`NIO`/`USD`), `phone`; validación mínima; `api.createSupplier` o `api.updateSupplier`; recargar lista; mensajes con `describeError`.
`PayablesPanel`:
- Carga `api.listPayables(token, { branchId, status: 'OPEN', limit: 100 })` y muestra tabla: proveedor, factura, moneda, total, pagado, saldo, próximo vencimiento, estado (`OPEN`/`PARTIAL`/`PAID` traducido), cuotas resumidas. Botón "Pago" (para `OPEN`/`PARTIAL`) abre `PayablePaymentModal`.
- `PayablePaymentModal`: muestra saldo, fecha de pago (default `nicaraguaTodayDateOnly()`), monto original (default saldo en moneda del payable, editable para pago parcial), cuenta de pago filtrada desde `PAYMENT_OPTIONS` sin `2101.01` y con `option.currency === payable.currency`; si `role === 'CAJERO'` solo `option.cash`; efectivo exige sesión de caja abierta (`api.getCurrentCashSession` existente o estado del padre) y envía `cashSessionId`; opcional `reference`; botón "Registrar pago". Generar `idempotencyKey` con `crypto.randomUUID()` al abrir el modal y conservarla para reintentos; tras éxito cerrar, recargar y avisar. Mostrar monto recibido/saldo.
- No mostrar cálculos FX en frontend; backend calcula y devuelve; opcional mostrar aviso tras guardar si `fxGainBaseNio`/`fxLossBaseNio` > 0.00.

`ExpensesView.tsx`:
- Ampliar `type Tab`; en navegación de tabs agregar botones "Cuentas por pagar" y "Proveedores" solo si `canHandle`; renderizar `PayablesPanel`/`SuppliersPanel` en `tab === ...`.
- En `ExpenseFormModal`, cuando `payment.code === '2101.01'`:
  - Cargar proveedores (`api.listSuppliers`) al abrir o al elegir CxP; `<select>` proveedor obligatorio; si no hay proveedores mostrar hint "Crea un proveedor en la pestaña Proveedores".
  - Campos `invoiceNumber` obligatorio y lista de cuotas (`useState<Array<{ dueDate: string; amountOriginal: string }>>`), por defecto una cuota con `dueDate` = fecha del gasto y `amountOriginal` = monto del gasto. Botón "Agregar cuota" (max 24) y eliminar cuota si hay más de una.
  - Validar en cliente: al menos 1 cuota, fechas válidas `>= expenseDate`, montos > 0, suma exacta al monto del gasto (comparar en centavos con `Math.round(Number(...)*100)`); mostrar error claro si no coincide.
  - Enviar `payable: { supplierId, invoiceNumber: invoiceNumber.trim(), installments }` solo cuando `payment.code === '2101.01'`; para otros pagos no enviar `payable`.
- Agregar mensajes de error nuevos a `ERROR_MESSAGES`: `PAYABLE_DETAILS_REQUIRED`, `PAYABLE_NOT_APPLICABLE`, `SUPPLIER_NOT_FOUND`, `SUPPLIER_CODE_EXISTS`, `PAYABLE_DUPLICATE_INVOICE`, `INSTALLMENT_SUM_MISMATCH`, `INVALID_INSTALLMENT_DUE_DATE`, `PAYABLE_NOT_FOUND`, `PAYABLE_BRANCH_REQUIRED`, `PAYABLE_WITHOUT_INSTALLMENTS`, `PAYMENT_EXCEEDS_BALANCE`, `INVALID_PAYMENT_AMOUNT`, `PAYMENT_CURRENCY_MISMATCH`, `FORBIDDEN_ACCOUNT`, `IDEMPOTENCY_CONFLICT`.

- [ ] **Step 2: Verificar build y tests frontend**

Run: `cd frontend; npm test; npm run build`
Expected: todos los tests PASS; `tsc --noEmit && vite build` OK.

- [ ] **Step 3: Commit**

```bash
git add frontend/src/views/ExpensesCxp.tsx frontend/src/views/ExpensesView.tsx
git commit -m "feat(cxp): add payables suppliers and payment UI"
```

---

### Task 9: Verificación integral, documentación y cierre de rama

**Files:**
- Modify: `docs/qa/cierre-fase2-cxp-2026-12-19.md` (nuevo resumen corto de alcance, migración, pruebas y endpoints)
- Opcional: actualizar `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` solo si el handoff mantiene una lista de bloques pendientes; no alterar decisiones cerradas.

**Interfaces:**
- Consumes: todo lo anterior.
- Produces: evidencia de suite completa, typecheck, build y revisión final.

- [ ] **Step 1: Aplicar migración y correr suite completa backend**

Run:
```powershell
cd backend
npx prisma validate
npx prisma generate
$env:DATABASE_URL=$env:TEST_DATABASE_URL; npx prisma migrate deploy
npm run typecheck
npm test
npm run build
```
Expected: migraciones al día; typecheck/build OK; todos los tests backend PASS (`253` previos + nuevos).

- [ ] **Step 2: Correr suite y build frontend**

Run:
```powershell
cd frontend
npm test
npm run build
```
Expected: todos los tests PASS; build OK.

- [ ] **Step 3: Chequeo de secretos/archivos rastreados**

Run desde raíz del repo:
```powershell
git status --short
git ls-files --others --exclude-standard
# ejecutar el script check-safe-tracked del repo si existe (ver package.json/scripts)
```
Expected: sin `.env`, uploads, capturas ni secretos en tracked/untracked; solo archivos del plan.

- [ ] **Step 4: Revisión final del diff**

Revisar `git diff main...HEAD --stat` y diff completo contra Review Focus y criterios de aceptación. Corregir hallazgos y volver a correr tests afectados. No fusionar si hay fallos.

- [ ] **Step 5: Commit de cierre**

```bash
git add docs/qa/cierre-fase2-cxp-2026-12-19.md docs/superpowers/plans/2026-12-19-cxp-formal.md
git commit -m "docs(cxp): record phase 2 accounts payable verification"
```

> Merge a `main`, push a `origin` y redeploy en Coolify se realizan solo después de confirmación del usuario y con la rama verificada en verde, siguiendo el handoff del proyecto.
