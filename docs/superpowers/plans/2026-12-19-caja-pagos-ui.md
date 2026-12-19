# Caja y Pagos en Interfaz — Plan de Implementación

> **Para agentes:** REQUIRED SUB-SKILL: usar `executing-plans` tarea por tarea. Pasos con checkbox.

**Objetivo:** Conectar las vistas Caja y Pagos del ERP al backend existente, añadiendo lecturas de historial de pagos y cuentas por cobrar (CxC), sin cambiar reglas financieras ya validadas.

**Arquitectura:** Backend Express/Prisma añade dos lecturas autenticadas de solo lectura: listado paginado de pagos por sucursal/cliente y estado de cuenta CxC por cliente. Frontend React consume esas lecturas y los endpoints existentes de apertura/cierre ciego de caja, cobro mixto y detalle de pago.

**Stack:** Node 22 + TypeScript 5 + Express 4 + Prisma 6 + PostgreSQL 16 + Zod; frontend React 19 + Vite 8 + TypeScript 5 + Vitest.

**Spec:** `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` §3.3, §3.5, §3.6, §6, §8; `docs/superpowers/plans/2026-12-19-caja-pagos.md`.

## Restricciones globales

- No cambiar reglas de arqueo ciego ni de pagos ya implementadas; solo lecturas nuevas y UI.
- Arqueo ciego: durante el cierre el cajero nunca ve `expectedCashNio`/`expectedCashUsd`; solo se muestra después de cerrar.
- Sobrantes: pasivo pendiente de revisión, nunca ingreso automático. Faltantes: CxC de empleado.
- Pago solo ADMIN/CAJERO; alcance por sucursal (`ADMIN` todas, demás asignadas).
- UI en español, sin exponer secretos; errores claros por código.
- `main` limpio; trabajar en `2026-12-19-caja-pagos-ui`; verificar suite completa, typecheck y builds antes de fusionar.

## Review Focus

- Un CAJERO no ve pagos ni CxC de otra sucursal al consultar historial o ledger.
- Un pago con saldo vencido o límite excedido devuelve mensaje específico en UI y no se duplica al reintentar con la misma `idempotencyKey`.
- Un pago con efectivo sin caja abierta se bloquea en UI antes de enviar; transferencia/tarjeta funciona sin caja.
- Al cerrar caja, la UI no muestra el esperado antes de confirmar el conteo; el resultado distingue faltante, sobrante y cuadrado.
- Un cobro aplicado a CxC reduce la deuda y actualiza el ledger; los pagos aplicados a guías muestran saldo restante correcto.

---

### Tarea 1: Lecturas backend de pagos y CxC

**Archivos:**
- Modify: `backend/src/services/payment.service.ts`
- Create: `backend/src/services/customer-ledger.service.ts`
- Modify: `backend/src/routes/payment.routes.ts`
- Modify: `backend/src/routes/customer.routes.ts`
- Create: `backend/tests/db/payment-ledger-read.test.ts`

**Interfaces:**
- Produce: `listPayments(prisma, actor, { branchId?, customerId?, page, limit })` → `{ payments: PaymentListItem[]; total: number }`; `serializePaymentListItem`; `getCustomerLedger(prisma, actor, customerId, { branchId? })`.
- `GET /api/v1/payments?branchId=&customerId=&page=&limit=` (ADMIN/CAJERO) → `{ payments: [...serializePayment + customer], pagination }`.
- `GET /api/v1/customers/:id/ledger?branchId=` (ADMIN/CAJERO/CONTADOR) → `{ customer, summary, entries }`.

- [ ] **Step 1: Write failing integration test** `payment-ledger-read.test.ts`:
  1. Sin token: `GET /api/v1/payments` y `GET /api/v1/customers/x/ledger` → 401.
  2. Crea pago de crédito sobre guía de cliente con `useCredit=true`; CAJERO de la sucursal lista pagos filtrando por `branchId` y `customerId`; respuesta trae `receiptNumber`, `creditAmountNio`, `customer.fullName`; `GET /customers/:id/ledger` trae `summary.totalBalanceNio`, entry `CREDIT_SALE` con `dueDate`, `isOverdue=false`.
  3. Actualiza `dueDate` de la entrada a ayer con Prisma y consulta ledger: `summary.overdueBalanceNio` iguala saldo, entry `isOverdue=true`.
  4. CAJERO de otra sucursal consultando `branchId` ajeno → 403 `BRANCH_FORBIDDEN`; ADMIN puede; OPERADOR_BODEGA sobre ledger → 403 `FORBIDDEN`; CONTADOR puede leer ledger.
  5. Cliente inexistente → 404 `CUSTOMER_NOT_FOUND`; cliente sin deuda → entries vacío y summary 0.
- [ ] **Step 2: Run test to verify RED.** `npm.cmd --workspace backend test -- db/payment-ledger-read.test.ts` → falla (rutas 404/método ausente).
- [ ] **Step 3: Implement backend reads.**
  - Reutiliza `serializePayment` y `assertBranch` para el alcance. El listado ordena `createdAt desc, id desc`, incluye `customer { id, code, fullName }`, devuelve `pagination { page, limit, total, pages }`.
  - Ledger filtra `balanceNio > 0` y estados `OPEN|PARTIAL|OVERDUE`; ordena `dueDate asc, createdAt asc`; `isOverdue = dueDate < hoy Nicaragua`; summary `totalBalanceNio`, `overdueBalanceNio`, `openEntries`; incluye `shipment.trackingCode` y `payment.receiptNumber`.
  - Valida query con Zod; importes serializados a 2 decimales.
- [ ] **Step 4: Run test GREEN** y luego `npm.cmd --workspace backend run typecheck`.
- [ ] **Step 5: Commit** `feat: add payment history and customer ledger read endpoints`.

---

### Tarea 2: Cliente API frontend y formatos

**Archivos:**
- Modify: `frontend/src/api.ts`
- Modify: `frontend/src/api.test.ts`
- Modify: `frontend/src/lib/format.ts`
- Modify: `frontend/src/lib/format.test.ts`

**Interfaces:**
- Tipos: `CashSession`, `ClosedCashSession`, `PaymentTender`, `Payment`, `PaymentListItem`, `CustomerLedgerEntry`, `CustomerLedger`, `CreatePaymentInput`; métodos `getCurrentCashSession(token, branchId)`, `openCashSession`, `closeCashSession`, `createPayment`, `getPayment`, `listPayments`, `getCustomerLedger`.
- Helpers: `TENDER_METHOD_LABELS`, `PAYMENT_LABEL`, `ledgerStatusLabel`, `ledgerStatusTone`.

- [ ] **Step 1: Add failing tests** en `api.test.ts`: `getCurrentCashSession` codifica `branchId` y devuelve sesión/null; `createPayment` envía payload con idempotencia; `listPayments` arma query; `getCustomerLedger` codifica id y branchId. En `format.test.ts`: etiquetas de métodos de pago y estados de ledger.
- [ ] **Step 2: Run tests RED.** `npm.cmd --workspace frontend test`.
- [ ] **Step 3: Implement types, methods and format helpers** according to backend contracts.
- [ ] **Step 4: Run tests GREEN.**
- [ ] **Step 5: Commit** `feat: add cash and payments API client types`.

---

### Tarea 3: Vista Caja

**Archivos:**
- Create: `frontend/src/views/CashView.tsx`
- Modify: `frontend/src/App.tsx`

**Interfaces:**
- `CashViewProps { token: string; branchId: string; branchName: string; onUnauthorized: () => void }`.

- [ ] **Step 1: Implement `CashView`:**
  - Carga `getCurrentCashSession(token, branchId)` en montaje/cambio de sucursal; 401 llama `onUnauthorized`.
  - Sin sesión: formulario de apertura con fondo inicial NIO/USD (default `0.00`, patrón 2 decimales), botón `Abrir sesión de caja`; muestra `OPEN_CASH_SESSION_EXISTS`, `BRANCH_INACTIVE` en español.
  - Con sesión: tarjeta con estado, fecha apertura y fondo; formulario de cierre ciego con conteo NIO/USD y aviso explícito de que el esperado se conoce solo al cerrar; no renderiza `expected*` antes de cerrar.
  - Resultado de cierre: esperado, contado y diferencia por moneda; faltante → “Faltante registrado como cuenta por cobrar del empleado”; sobrante → “Sobrante registrado como pasivo pendiente de revisión”; cuadrado → mensaje OK. Botón `Abrir nueva sesión` vuelve al formulario.
  - Errores: `CASH_SESSION_NOT_FOUND`, `CASH_SESSION_ALREADY_CLOSED`, `CASHIER_EMPLOYEE_PROFILE_REQUIRED`, `EXCHANGE_RATE_NOT_FOUND`, `UNAUTHENTICATED`.
- [ ] **Step 2: Wire in `App.tsx`** for `cash` view (`ADMIN`/`CAJERO`), remove `cash` from `COMING_SOON` and quitar chip `Pronto` para Caja.
- [ ] **Step 3: Verify** `npm.cmd --workspace frontend run build`.
- [ ] **Step 4: Commit** `feat: add blind cash session UI`.

---

### Tarea 4: Vista Pagos y CxC

**Archivos:**
- Create: `frontend/src/views/PaymentsView.tsx`
- Create: `frontend/src/components/PaymentReceipt.tsx`
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/views/DashboardView.tsx`
- Modify: `frontend/src/styles.css`

**Interfaces:**
- `PaymentsViewProps { token: string; role: string; branchId: string; onUnauthorized: () => void; onNavigateCash: () => void }`.

- [ ] **Step 1: Implement tabs `Nuevo pago`, `Cuentas por cobrar`, `Historial`.**
  - Nuevo pago: buscador de clientes con debounce y selección; carga guías del cliente en la sucursal (`listShipments` limit 100) y filtra saldo pendiente (`totalBaseNio - paidBaseNio > 0`) y estados no `ANULADO`/`ABANDONADO`; selección múltiple con monto NIO editable por guía (default saldo pendiente). Consulta `getCurrentCashSession` de la sucursal.
  - Tenders dinámicos: método del enum, moneda fija para CASH/TRANSFER y selector para CARD_POS/CHANGE_RETURN; referencia obligatoria para transferencia/tarjeta; botón agregar/quitar. Valida en cliente que exista monto positivo y que si hay efectivo/`CHANGE_RETURN` exista caja abierta, mostrando botón `Ir a Caja`. Muestra total a aplicar en NIO, total recibido NIO/USD y aviso de que la conversión se calcula en servidor.
  - Crédito: checkbox visible si `customer.creditEnabled`; para ADMIN campo opcional `creditExceptionReason`; envía `useCredit` solo si marcado. Genera `idempotencyKey` una vez por intento y la conserva en reintentos; la rota al completar con éxito o nuevo cobro.
  - Envío `createPayment` con `branchId`, `cashSessionId` (si hay sesión), `customerId`, `allocations`, `tenders`, opcionales. Éxito muestra `PaymentReceipt` con `receiptNumber`, cliente, total aplicado, crédito, vencimiento, tenders, allocations y ledger; botón `Nuevo cobro`. Errores mapeados: `CASH_SESSION_REQUIRED`, `CREDIT_NOT_ENABLED`, `CREDIT_LIMIT_EXCEEDED`, `OVERDUE_CREDIT_BLOCKED`, `CREDIT_EXCEPTION_FORBIDDEN`, `INVALID_TENDER`, `INSUFFICIENT_TENDER`, `UNDERPAYMENT_FX`, `OVERPAYMENT`, `ALLOCATION_EXCEEDS_BALANCE`, `MIXED_CUSTOMER_BATCH`, `PAYMENT...`.
  - Cuentas por cobrar: buscador de clientes; al seleccionar carga `getCustomerLedger` con branchId; muestra resumen (saldo total, saldo vencido, partidas abiertas) y tabla con guía, vencimiento, estado, monto, pagado, saldo, marca de vencido; botón `Registrar pago` preselecciona cliente y cambia a Nuevo pago. Si no hay deuda, estado vacío.
  - Historial: `listPayments` por sucursal con paginación; tabla recibo, fecha, cliente, total aplicado, crédito, vencimiento; clic `Ver recibo` carga `getPayment` y abre `PaymentReceipt` en modal o panel.
- [ ] **Step 2: `PaymentReceipt`** reutilizable en éxito e historial; montos `formatMoney(..., 'NIO')`, fechas `formatDateTime`, métodos con etiquetas.
- [ ] **Step 3: Wire in `App.tsx`** for `payments`; remove de `COMING_SOON`, quitar `Pronto`; Dashboard `onNavigate` type incluye `cash`/`payments`, añade accesos rápidos Caja y Pagos y actualiza chips de próximos módulos.
- [ ] **Step 4: Styles** en `styles.css`: tabs, filas de tender, resumen de pago, tarjeta de recibo, badges de vencimiento, grilla de caja, responsive móvil.
- [ ] **Step 5: Verify** frontend tests + build; probar localmente flujo login → caja abrir/cerrar → nuevo pago → CxC → historial con backend local y PostgreSQL embebido.
- [ ] **Step 6: Commit** `feat: add payments, receivables and payment history UI`.

---

### Tarea 5: Verificación y cierre

- [ ] **Step 1:** `npm.cmd --workspace frontend test`.
- [ ] **Step 2:** `npm.cmd --workspace frontend run build`.
- [ ] **Step 3:** `npm.cmd --workspace backend run typecheck`.
- [ ] **Step 4:** suite backend completa con `TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55432/paqueteria_erp_test`.
- [ ] **Step 5:** `npm.cmd --workspace backend run build`; `node scripts/check-safe-tracked.mjs`.
- [ ] **Step 6:** revisión fresca cavecrew-reviewer; corregir Critical/Important con TDD; re-verificar.
- [ ] **Step 7:** merge fast-forward a `main`, push `origin/main`, redeploy Coolify app `scwpm6rlxyn2dpv5onmu8exw`, verificar público `https://paquetesshop.rinconmix.store` health 200, `/api/v1/payments` y `/api/v1/customers/x/ledger` sin token 401, asset nuevo.
