# QA de cierre — Fase 2 liquidaciones COD formales (T14B)

Fecha: 2026-12-20

## Alcance validado

- Submayor formal de liquidaciones COD a comercios con modelo `CodSettlement` y acumuladores `Shipment.codCollectedNio` / `DeliveryStop.codCollectedNio`.
- Reconocimiento del recaudo COD como pasivo `2103.01` (Valores Recaudados COD por Liquidar) hasta su liquidación al comercio.
- Recaudo COD en mostrador con cobro completo (flete + COD) y separación de pasivo `2103.01` dentro del asiento `PAYMENT`.
- Recaudo COD en ruta con separación de flete y COD dentro del asiento `COURIER_SETTLEMENT`; la tarifa de entrega no duplica ingreso ni toca guías no-COD.
- Liquidación de ruta acredita `2103.01` por el COD recaudado; el pago al comercio debita `2103.01`, acredita `4101.03` por comisión y `1101.01`/`1102.01` por el neto.
- La lógica no-COD de pagos, entregas, liquidación de ruta, arqueo y asientos se mantiene idéntica; los tests existentes permanecen verdes sin cambiar sus expectativas.

## Evidencia ejecutada

- Backend: 54 archivos / 296 tests PASS con PostgreSQL 16 local (`paqueteria_erp_test`).
- Frontend: 5 archivos / 43 tests PASS.
- Backend `tsc --noEmit`: OK.
- Backend build (`tsc -p tsconfig.json`): OK.
- Frontend build (`tsc --noEmit && vite build`): OK (aviso no bloqueante de chunk > 500 kB, `index-_OSWTT2T.js` 545.96 kB).
- `node scripts/check-safe-tracked.mjs`: PASS, 254 archivos rastreados, sin rutas sensibles.
- `npx prisma validate`: schema válido.
- `npx prisma migrate status`: 12 migraciones, `Database schema is up to date!`, sin migraciones pendientes.

## Migración

- `20261220120000_cod_settlement`: columnas `Shipment.codCollectedNio` y `DeliveryStop.codCollectedNio` (`DECIMAL(14,2) NOT NULL DEFAULT 0`), tabla `CodSettlement` con índice único `CodSettlement_shipmentId_key` y FKs a `Shipment`, `Customer`, `Branch` y `CashRegisterSession` (`ON DELETE RESTRICT`, sesión `ON DELETE SET NULL`).

## Endpoints

- `POST /api/v1/cod-settlements` — liquidar una guía COD entregada y recaudada (roles `ADMIN`, `CONTADOR`, `CAJERO`). Body: `shipmentId`, `commissionNio` (opcional, no negativa), `paymentAcctCode` (`1101.01` caja | `1102.01` banco), `cashSessionId` (obligatorio si caja). Responde `201` con `settlement` y `replayed: false`.
- `GET /api/v1/cod-settlements` — listado de liquidaciones con filtros `branchId`/`customerId` (roles `ADMIN`, `CONTADOR`, `CAJERO`; alcance por sucursal).
- `GET /api/v1/cod-settlements/pending` — guías COD entregadas y recaudadas pendientes de liquidar (filtro `branchId`).

## Cuentas y asientos

- Recaudo COD mostrador/ruta: Dr caja/banco por flete + COD; Cr `4101.02` flete neto; Cr `2102.01` IVA del flete; Cr `2103.01` mercadería COD.
- Liquidación COD: Dr `2103.01` bruto; Cr `4101.03` comisión de recaudo; Cr `1101.01`/`1102.01` neto.
- `JournalEntry` balanceado dentro de `prisma.$transaction`, módulo `COD_SETTLEMENT`; asientos publicados inmutables; período cerrado lo bloquea trigger SQL.
- Redondeo `ROUND_HALF_UP` con `roundHalfUp`/`toDecimal`; bruto = `codAmountNio`, neto = bruto − comisión, ambos redondeados al centavo.

## Reglas de recaudo mostrador/ruta

- Mostrador: cobro COD exige pago completo (flete + COD); se separa pasivo `2103.01` del ingreso por flete en el asiento `PAYMENT`.
- Ruta: cobro en ruta separa flete y COD; el asiento `COURIER_SETTLEMENT` acredita `2103.01` solo por COD recaudado y no duplica tarifa de entrega ni toca guías no-COD.

## Liquidación banco/caja y arqueo

- Pago en banco (`1102.01`): no exige sesión; rechaza `cashSessionId` con `422 CASH_SESSION_NOT_APPLICABLE`.
- Pago en caja (`1101.01`): exige `CashRegisterSession` `OPEN` de la misma sucursal y del cajero o `ADMIN`; errores `CASH_SESSION_REQUIRED`, `CASH_SESSION_CLOSED` (409), `CASH_SESSION_BRANCH_MISMATCH`, `CASH_SESSION_FORBIDDEN`.
- `CAJERO` solo opera caja (`1101.01`); banco con `CAJERO` responde `403 CAJERO_CASH_ONLY`.
- Liquidación COD en caja reduce el efectivo esperado de su sesión; efectivo insuficiente al cerrar sigue bloqueando con `INVALID_CASH_BALANCE`.

## Validaciones y concurrencia

- Errores de estado: `COD_NOT_APPLICABLE`, `COD_NOT_DELIVERED`, `COD_NOT_COLLECTED`, `COD_CUSTOMER_REQUIRED`, `INVALID_COD_COMMISSION`.
- Duplicados: `409 COD_ALREADY_SETTLED`; concurrencia con `pg_advisory_xact_lock` (`cod-settlement:<shipmentId>` y `cash-session:<cashSessionId>`) e índice único `CodSettlement_shipmentId_key`: dos solicitudes simultáneas generan una sola liquidación (`201` + `409`).

## Pendientes externos controlados (no bloquean Fase 2 COD)

1. **Factura electrónica DGI** (`T19B`): fuera del lanzamiento; pendiente de proveedor autorizado, serie/numeración fiscal y notas de crédito fiscales.
2. **`PayrollRun`** mensual (`T15B`): contabilización masiva de nómina pendiente; independiente de COD.
3. **CPA/Legal:** confirmaciones contables pendientes heredadas de Fase 1 (cuenta contable/plazo de sobrantes, IVA de entrega, comisiones `CARD_POS`).

## Riesgos menores / seguimiento

- Frontend bundle > 500 kB después de minificación (`545.96 kB`); no bloquea operación; considerar code splitting.
- Chunk warning de Vite 8 es informativo; no afecta despliegue.
- `prisma validate`/`prisma migrate status` requieren `DATABASE_URL` (no `TEST_DATABASE_URL`); ejecutados apuntando a la base de prueba local.
