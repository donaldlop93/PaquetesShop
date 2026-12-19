# Gastos, comprobantes y cierre de caja — Plan de implementación

**Goal:** Registrar gastos operativos con asiento contable y comprobante privado; resolver sobrantes de arqueo y liquidar cuentas por cobrar de empleados.

**Architecture:** Servicios Prisma transaccionales (`expense.service.ts`, `cash-overage.service.ts`, `employee-receivable.service.ts`), rutas autenticadas con RBAC por rol/sucursal, uploads privados JPEG/WebP en `UPLOAD_DIR`, y vista `ExpensesView` en el frontend.

**Tech Stack:** Node 22 + TypeScript 5 + Express 4 + Prisma 6 + PostgreSQL 16 + Zod; React 19 + Vite 8.

**Spec:** `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` §3.5, §3.13, §6, §8 (T15); `docs/spec/REQUERIMIENTOS_TECNICOS_COMPLETOS.md` §4.5, §5.1, §7.

## Global Constraints

- Gasto: asiento en la misma transacción (`EXPENSE`), cuentas activas/postables, `amountBaseNio` con tasa Soft-Guard de la fecha del gasto.
- Pagos permitidos: Caja NIO `1101.01`, Caja USD `1101.02`, Banco NIO `1102.01`, Banco USD `1102.02`, CxP `2101.01`.
- Gasto desde caja exige sesión `OPEN` de la misma sucursal y dueño (o `ADMIN`).
- Comprobantes privados: JPEG/WebP máx 2 MB, descarga con JWT.
- Sobrantes `CashOverage`: pasivo `2104.03`; `RECLASSIFIED` con cuenta destino y motivo; `RECOGNIZED_AS_INCOME` solo `ADMIN` tras plazo de retención (30 días por defecto) contra `4202.01`; nunca netear.
- CxC empleados: liquidación solo `ADMIN`/`CONTADOR`; `CASH_REPLENISHMENT` (Debe `1101.01`, requiere sesión abierta) o `BANK_TRANSFER` (Debe `1102.01`); Haber `1103.02`.

## Tareas

### Task 1: Esquema y configuración
- [ ] `User` ya tiene `tokenVersion`; agregar `CashOverage.resolutionJournalEntryId` y `EmployeeReceivable.settlementCashSessionId` + relación; migración `20261219040000_expenses_overage_settlement`.
- [ ] `env.ts`/`app.ts`/`server.ts`: `UPLOAD_DIR`, `OVERAGE_INCOME_HOLD_DAYS`, `AppOptions.uploadDir`, `overageIncomeHoldDays`; actualizar tests de env.

### Task 2: Uploads y gastos
- [ ] Tests de integración primero; implementar `upload.routes.ts` (`POST/GET /api/v1/uploads`), `expense.service.ts` y `expense.routes.ts` (`GET/POST /api/v1/expenses`); montar en `app.ts`.
- [ ] Integrar gastos de caja en `computeExpectedCash` (ya resta `BusinessExpense` por sesión).

### Task 3: Sobrantes y CxC empleados
- [ ] Tests de integración primero; implementar `cash-overage.service.ts` + `cashOverage.routes.ts` (`GET /api/v1/cash-overages`, `POST /:id/resolve`).
- [ ] Implementar `employee-receivable.service.ts` + `employeeReceivable.routes.ts` (`GET /api/v1/hr/employee-ar`, `POST /:id/settle`); sumar reposiciones en caja a `computeExpectedCash`.

### Task 4: Frontend y despliegue
- [ ] `frontend/src/api.ts` tipos/métodos; `ExpensesView.tsx` con pestañas Gastos, Sobrantes y CxC empleados; conectar en `App.tsx`/nav para `ADMIN`, `CAJERO`, `CONTADOR`.
- [ ] Tests frontend, suite backend completa, typecheck, builds, `check-safe-tracked`, revisión fresca, merge a `main`, push y deploy Coolify con migración.
