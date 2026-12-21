# QA de cierre — Fase 2 planilla mensual por sucursal (`PayrollRun`)

Fecha: 2026-12-20

## Alcance validado

- `PayrollRun` gana `branchId` con unicidad por `(branchId, periodCode)`; migración `20261220130000_payroll_run_branch` con backfill a sucursal principal (`isMain=true`) antes de imponer `NOT NULL`.
- Servicio `payroll.service.ts` calcula cada `PayrollItem` con el `PayrollConfig` vigente (`effectiveFrom <= fin de período`) y los helpers existentes de `mitrab.service.ts`; crea ítems, asiento `PAYROLL` y liquidación de CxC de empleados en una sola `prisma.$transaction`.
- Deducción de cuentas por cobrar de empleados (`1103.02`) solo por el monto íntegro deducible; el neto nunca es negativo.
- Boletas PDF internas en Carta con `pdfkit` desde los ítems inmutables del run, sin PII innecesaria ni cuentas bancarias.
- `HrView` agrega pestaña «Planilla» visible solo para `ADMIN`/`CONTADOR`.

## Evidencia ejecutada

- Backend: 55 archivos / 307 tests. **307 PASS** tras corregir fechas deterministas del test de crédito vencido de `payment-routes` (ajeno a lógica de planilla).
- Payroll en verde: `payroll-routes.test.ts` 10/10, `mitrab.test.ts` 6/6, `schema-finance.test.ts` 10/10, `pdf.test.ts` 1/1, `seed.test.ts` 3/3.
- Frontend: 5 archivos / 46 tests PASS.
- Backend `tsc --noEmit` (typecheck): OK.
- Backend build (`tsc -p tsconfig.json`): OK.
- Frontend build (`tsc --noEmit && vite build`): OK (aviso no bloqueante de chunk > 500 kB, `index-CSxuRkNd.js` 557.93 kB).
- `node scripts/check-safe-tracked.mjs`: PASS, 261 archivos rastreados, sin rutas sensibles.
- `npx prisma validate`: schema válido.
- `npx prisma migrate status`: **13 migraciones**, `Database schema is up to date!`, sin pendientes.

## Migración

- `20261220130000_payroll_run_branch`: columna `PayrollRun.branchId` con backfill a sucursal principal, `NOT NULL`, índice único `PayrollRun_branchId_periodCode_key` y FK a `Branch` (`ON DELETE RESTRICT`). `PayrollConfig`/`PayrollItem` ya existían desde `init` y se pueblan por seed.

## Configuración provisional (seed, sujeto a CPA/AUD-018)

- `effectiveFrom` = 2026-01-01.
- `inssEmployeeRate` = `0.0700`; `inssEmployerRate` = `0.2150`; `inatecRate` = `0.0200`.
- `vacationDaysPerMo` = `2.5000`; `aguinaldoMonthlyPct` = `0.0833`; `severanceMaxMonths` = 5.
- `inssSalaryCapNio` = `50000.00`; `minWageNio` = `10000.00`.
- `irBracketsJson` provisional: `≤100 000` 0% base 0; `≤200 000` 15% base 0; `≤350 000` 20% base 15 000; `≤500 000` 25% base 45 000; `>500 000` 30% base 82 500.

## Fórmulas por empleado

- `grossIncomeNio` = `roundHalfUp(baseSalaryNio + commissionsNio)`.
- INSS laboral = `roundHalfUp(min(gross, inssSalaryCapNio) × 0.0700)`; patronal = `min(gross, cap) × 0.2150`; INATEC = `gross × 0.0200` (sin tope).
- IR mensual = anualizar `(gross − INSS laboral) × 12`, aplicar brackets, dividir entre 12; usa `gross` con comisiones (no solo salario base).
- Vacaciones = `gross × 2.5 / 30`; aguinaldo = `gross × 0.0833`; indemnización = `gross / 12`.
- Neto = `gross − INSS laboral − IR − otras deducciones − CxC deducida`; se rechaza `PAYROLL_DEDUCTIONS_EXCEED_NET` si `gross − INSS laboral − IR − otras deducciones < 0`.

## Asiento matriz #7 (ejemplo 1 empleado, base 20 000.00, sin ajustes)

| Cuenta | Concepto | Debe | Haber |
| --- | --- | --- | --- |
| `5201.02` | Sueldos brutos | 20 000.00 | |
| `5201.03` | Cuota patronal INSS + INATEC (4 300.00 + 400.00) | 4 700.00 | |
| `5201.04` | Provisiones laborales (vacaciones + aguinaldo + indemnización) | 4 999.34 | |
| `2104.01` | Nómina neta por pagar | | 16 963.33 |
| `2104.02` | Retenciones (INSS laboral 1 400.00 + IR 1 636.67 + patronal 4 300.00 + INATEC 400.00) | | 7 736.67 |
| `2105.01` | Provisión vacaciones | | 1 666.67 |
| `2105.02` | Provisión aguinaldo | | 1 666.00 |
| `2105.03` | Provisión indemnización | | 1 666.67 |

Debe total = Haber total = 29 699.34. Asiento publicado inmutable; período cerrado lo revierte vía trigger SQL (`ACCOUNTING_PERIOD_CLOSED`).

Con deducciones adicionales (`otherDeductions` 500.00 + CxC 1 000.00):
- `2104.02` pasa a 8 236.67 (retenciones + otras deducciones 500.00).
- Se agrega línea `Cr 1103.02` = 1 000.00 (deducción CxC empleados); el asiento sigue cuadrado.
- CxC se liquida con `status=SETTLED`, `settledMethod=PAYROLL_DEDUCTION`, `settlementJournalEntryId` = asiento del run.

## Endpoints

- `POST /api/v1/hr/payroll-runs` — emite planilla (roles `ADMIN`, `CONTADOR`). Body: `branchId?`, `periodCode` (`YYYY-MM`), `commissions?[]`, `otherDeductions?[]`. Responde `201` con `run` y `replayed: false`.
- `GET /api/v1/hr/payroll-runs` — listado con filtros `branchId`/`periodCode` (roles `ADMIN`, `CONTADOR`; alcance por sucursal).
- `GET /api/v1/hr/payroll-runs/:id` — detalle (roles `ADMIN`, `CONTADOR`).
- `GET /api/v1/hr/payroll-runs/:id/items/:itemId/payslip.pdf` — boleta PDF Carta (roles `ADMIN`, `CONTADOR`); sin cuentas bancarias ni secretos.

## RBAC por sucursal

- `ADMIN` y `CONTADOR` operan planilla; `CAJERO` responde `403 FORBIDDEN`.
- `assertBranchAccess` por sucursal: sucursal ajena responde `403 BRANCH_FORBIDDEN` (POST, GET detalle y boleta).
- Concurrencia: `pg_advisory_xact_lock(hashtext('payroll-run:<branchId>:<periodCode>'))` + índice único `(branchId, periodCode)`; doble POST simultáneo produce un solo run y `409 PAYROLL_RUN_ALREADY_EXISTS` en el segundo.

## Errores validados

`PAYROLL_RUN_ALREADY_EXISTS` (409), `PAYROLL_CONFIG_MISSING`, `PAYROLL_NO_EMPLOYEES`, `PAYROLL_EMPLOYEE_INVALID`, `PAYROLL_DEDUCTIONS_EXCEED_NET`, `ACCOUNTING_PERIOD_CLOSED`, `BRANCH_INACTIVE`, `PAYROLL_RUN_NOT_FOUND` (404), `PAYROLL_ITEM_NOT_FOUND` (404), `BRANCH_FORBIDDEN` (403), `FORBIDDEN` (403), `VALIDATION_ERROR`/`400` para `periodCode` no mensual.

## Pendientes CPA/legal (AUD-018) — no bloquean Fase 2 planilla

1. **Techos INSS** (`inssSalaryCapNio=50000.00` provisional).
2. **Salario mínimo** (`minWageNio=10000.00` provisional; solo advierte, no bloquea).
3. **Ausencias/subsidios**: la planilla no descuenta ausencias ni aplica subsidios INSS; pendiente de criterio.
4. **Vacaciones / 13.º mes / Art. 45**: provisiones mensuales estimadas (`gross × 2.5/30`, `gross × 0.0833`, `gross/12`); pendiente validación de método de provisión.
5. **Validez de cuentas provisionales**: `2104.x`, `2105.x` y `1103.02` pendientes de confirmación contable definitiva.

## Pendientes externos controlados

1. **Factura electrónica / validación fiscal DGI**: la boleta es interna y declara «no es factura electronica DGI»; retenciones IR e INSS/INATEC pendientes de validación fiscal definitiva.
2. **Confirmación CPA/legal** de todos los valores provisionales anteriores.

## Riesgos menores / seguimiento

- Test backend preexistente corregido en esta rama: `payment-routes > handles partial payment with credit …` usaba `dueDate = new Date(Date.now() − 86400000)`, dependiente de la ventana horaria frente a `dateOnlyToUtcDate(nicaraguaToday())`; entre 18:00 y 24:00 hora Nicaragua el vencimiento no se detectaba. Se fijó una fecha pasada determinista (`Date.UTC(2020, 0, 1)`) en `payment-routes.test.ts`; lógica de pagos sin cambios.
- Bug latente preexistente en `accounting.service.ts` `nextEntryNumber` (usa `count + 1` en vez de `max + 1`); produce colisión de `entryNumber` solo con base de prueba sucia (huecos en numeración). No se observa en base limpia.
- Frontend bundle > 500 kB tras minificación (557.93 kB, creció por `PayrollPanel`); no bloquea; considerar code splitting.
- Aviso de deprecación de `package.json#prisma` (Prisma 7) en `prisma validate`/`migrate status`; no bloquea.
