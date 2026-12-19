# QA de cierre — Fase 2 CxP formal (proveedores, cuotas multi-vencimiento y pagos)

Fecha: 2026-12-19

## Alcance validado

- Submayor formal de cuentas por pagar con `Supplier`, `PayableInstallment`, `PayablePayment` y `PayablePaymentAllocation`.
- Gasto pagado con `2101.01` exige proveedor, factura y cuotas; crea `Payable` dentro de la misma transacción del asiento `EXPENSE`.
- Cuotas multi-vencimiento con `installmentNumber`, `dueDate`, montos `original`/`baseNio` y suma de cuotas exacta contra el total (`INSTALLMENT_SUM_MISMATCH` si no cuadra).
- Pagos parciales/totales con asignación FIFO por vencimiento; centavos residuales liberan exactamente la base histórica y el último pago deja `saldo = 0.00`.
- Idempotencia de pagos por `idempotencyKey`: replay con mismo payload (`200 replayed`), payload distinto `409 IDEMPOTENCY_CONFLICT`, sobrepago `422 PAYMENT_EXCEEDS_BALANCE`.
- Diferencial cambiario realizado en pagos USD: pérdida `5301.01`, ganancia `4201.01`.
- Pago CxP en efectivo reduce `expectedCashNio/Usd` del arqueo; exige `CashRegisterSession` `OPEN` de la misma sucursal y del cajero o `ADMIN`.
- Reporte `ap-aging` por cuota con fallback a `Payable` legado sin cuotas (por `dueDate`).
- Backfill de migración: una cuota por cada `Payable` legado existente.

## Evidencia ejecutada

- Backend: 53 archivos / 273 tests PASS con PostgreSQL 16 local (`paqueteria_erp_test`).
- Frontend: 4 archivos / 35 tests PASS.
- Backend `tsc --noEmit`: OK.
- Backend build (`tsc -p tsconfig.json`): OK.
- Frontend build (`tsc --noEmit && vite build`): OK (aviso no bloqueante de chunk > 500 kB).
- `node scripts/check-safe-tracked.mjs`: PASS, 245 archivos rastreados, sin rutas sensibles.
- Migraciones aplicadas en local: 11; esquema al día (`Database schema is up to date!`), sin migraciones pendientes.

## Migración

- `20261219120000_cxp_formal`: tablas `PayableInstallment`, `PayablePayment`, `PayablePaymentAllocation`, columna `BusinessExpense.payableId` (única) y backfill de cuotas legadas.

## Endpoints

- `GET /api/v1/suppliers`, `POST /api/v1/suppliers`, `PATCH /api/v1/suppliers/:id` (roles `ADMIN`, `CONTADOR`; lectura `CAJERO`).
- `GET /api/v1/payables` (listado con filtros `branchId`, `supplierId`, `status` `OPEN|PAID|ALL`).
- `GET /api/v1/payables/:id` (detalle con cuotas y pagos).
- `POST /api/v1/payables/:id/payments` (pago parcial/total, idempotente, con diferencial cambiario).

## Reglas contables

- `JournalEntry` balanceado dentro de `prisma.$transaction`; asientos publicados inmutables; período cerrado lo bloquea trigger SQL.
- `PAYABLE_PAYMENT` registra principal + ganancia/pérdida cambiaria; `EXPENSE` vincula el `Payable`.
- RBAC por sucursal; `CAJERO` solo opera caja (`1101.01`, `1101.02`) en pagos CxP; filtros validados en backend.
- Redondeo `ROUND_HALF_UP` con `roundHalfUp`/`toDecimal`.

## Pendientes externos controlados (no bloquean Fase 2 CxP)

1. **Factura electrónica DGI** (`T19B`): fuera del lanzamiento; pendiente de proveedor autorizado, serie/numeración fiscal y notas de crédito fiscales.
2. **`PayrollRun`** mensual (`T15B`): contabilización masiva de nómina pendiente; independiente de CxP.
3. **CPA/Legal:** confirmaciones contables pendientes heredadas de Fase 1 (cuenta contable/plazo de sobrantes, IVA de entrega, comisiones `CARD_POS`).

## Riesgos menores / seguimiento

- Frontend bundle > 500 kB después de minificación; no bloquea operación; considerar code splitting.
- Chunk warning de Vite 8 es informativo; no afecta despliegue.
