# T19B Planilla Mensual (`PayrollRun`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Emitir planilla mensual por sucursal con cálculo MITRAB configurable, asiento contable `PAYROLL` balanceado, deducción de cuentas por cobrar `1103.02` y boletas PDF internas.

**Architecture:** `PayrollRun` gana `branchId` y unicidad por `(branchId, periodCode)`. Un servicio calcula cada `PayrollItem` con `PayrollConfig` vigente y helpers existentes de `mitrab.service.ts`, crea ítems y asiento en una transacción, y liquida cuentas por cobrar de empleados deducidas. Las boletas se generan con `pdfkit` desde los ítems inmutables del run. `HrView` agrega pestaña Planilla para `ADMIN`/`CONTADOR`.

**Tech Stack:** Node 22, TypeScript 5.9, Express 4, Prisma 6.19, PostgreSQL 16, Zod 3, React 19, Vite 8, Vitest, Supertest, pdfkit.

**Spec:** `docs/spec/REQUERIMIENTOS_TECNICOS_COMPLETOS.md` §4.4.2 líneas 166–203, §4.5 línea 208, §5.1 matriz #7 líneas 313–324, modelos `PayrollConfig`/`PayrollRun`/`PayrollItem` líneas 976–1024, endpoint línea 1221, T19B línea 1651; `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` Fase 2 línea 269 y AUD-018/CPA líneas 296/301/323.

## Global Constraints

- Backend: Node 22 + TypeScript + Express 4 + Prisma 6 + PostgreSQL 16 + Zod. Frontend: React 19 + Vite 8.
- Moneda funcional `NIO`; `Decimal(14,2)`; redondeo `ROUND_HALF_UP` con `roundHalfUp`/`toDecimal`.
- Todo evento financiero crea `JournalEntry` balanceado dentro de `prisma.$transaction`; asientos publicados inmutables; período cerrado bloqueado por trigger SQL.
- Cuentas matriz #7: `5201.02` sueldos bruto; `5201.03` cuota patronal INSS+INATEC; `5201.04` provisiones laborales; `2104.01` nómina neta por pagar; `2104.02` retenciones e impuestos por pagar; `2105.01` vacaciones; `2105.02` aguinaldo; `2105.03` indemnización; `1103.02` CxC empleados.
- Valores legales/fiscales provienen de `PayrollConfig` activo con `effectiveFrom <= fin de período`; valores seed son provisionales y requieren validación CPA/legal (`AUD-018`). No hardcodear tasas distintas a las fórmulas de provisión aquí definidas.
- Sin `tenantId`; RBAC por sucursal (`assertBranchAccess`); `ADMIN` y `CONTADOR` operan planilla; `CAJERO` no.
- No modificar lógica cerrada de beneficios, asistencia, permisos, recibos, pagos, CxP, COD ni arqueo.
- Sin secretos en código, tests, docs ni logs.
- Trabajar en rama `feat/fase2-payroll-run` del worktree actual. Un commit por tarea.
- Base de prueba local: `TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55432/paqueteria_erp_test`.

## Review Focus

1. **Deducción `1103.02` y otras deducciones:** el neto nunca es negativo; cuentas por cobrar se liquidan solo por el monto completo deducido y el asiento cuadra con `Cr 1103.02` y `Cr 2104.02` por otras deducciones. Cubrir en Task 2.
2. **IR con comisiones:** el IR mensual usa `grossIncomeNio = baseSalaryNio + commissionsNio` menos INSS laboral antes de anualizar; no usar solo salario base. Cubrir en Task 2.
3. **Doble emisión concurrente:** dos POST simultáneos para misma sucursal/período generan un solo run y un solo asiento; el segundo devuelve `409 PAYROLL_RUN_ALREADY_EXISTS`. Cubrir en Task 2.
4. **Período contable cerrado:** si el período del `entryDate` está `CLOSED`, la transacción revierte run, ítems y liquidaciones de CxC. Cubrir en Task 2.
5. **Boleta sin PII innecesaria:** PDF Carta con datos de empleado, período, devengos, deducciones, neto y provisión; sin secretos ni cuentas bancarias. Cubrir en Task 3.

---

### Task 1: Schema `PayrollRun.branchId` y unicidad por sucursal/período

**Files:**
- Modify: `backend/prisma/schema.prisma`
- Create: `backend/prisma/migrations/20261220130000_payroll_run_branch/migration.sql`
- Modify: `backend/tests/schema-finance.test.ts`

**Interfaces:**
- Produces: `PayrollRun.branchId String`, `PayrollRun.branch Branch @relation(...)`, `Branch.payrollRuns PayrollRun[]`, `@@unique([branchId, periodCode])`; conserva `@@index([periodCode])` o usa índice equivalente.
- Produce: migración con backfill de runs existentes a la sucursal `isMain = true` antes de `NOT NULL` y FK.

- [ ] **Step 1: Agregar aserciones fallidas en `schema-finance.test.ts`**
  - Afirmar `field('PayrollRun', 'branchId')`, `field('PayrollRun', 'branch')`, `field('Branch', 'payrollRuns')`.
  - Afirmar índice único `PayrollRun_branchId_periodCode_key` presente en DMMF/modelo.
- [ ] **Step 2: Ejecutar test y ver fallo**
  - Run: `cd backend; $env:TEST_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:55432/paqueteria_erp_test'; npx.cmd vitest run tests/schema-finance.test.ts`
  - Expected: FAIL por campo `branchId`/modelo sin actualizar.
- [ ] **Step 3: Modificar schema y crear migración**
  - `PayrollRun`: agregar `branchId String`, `branch Branch @relation(fields: [branchId], references: [id])`, `@@unique([branchId, periodCode])`; `Branch`: agregar `payrollRuns PayrollRun[]`.
  - `migration.sql`: `ALTER TABLE "PayrollRun" ADD COLUMN "branchId" TEXT;` luego `UPDATE "PayrollRun" SET "branchId" = (SELECT id FROM "Branch" WHERE "isMain" = true LIMIT 1) WHERE "branchId" IS NULL;` luego `ALTER TABLE "PayrollRun" ALTER COLUMN "branchId" SET NOT NULL;`, agregar FK a `Branch(id)` con `ON DELETE RESTRICT ON UPDATE CASCADE`, crear `CREATE UNIQUE INDEX "PayrollRun_branchId_periodCode_key" ON "PayrollRun"("branchId", "periodCode");`. La migración debe ser segura si la tabla está vacía.
- [ ] **Step 4: Verificar**
  - Run: `cd backend; npx.cmd prisma validate; npx.cmd prisma generate; $env:DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:55432/paqueteria_erp_test'; npx.cmd prisma migrate deploy; npx.cmd prisma migrate status; $env:TEST_DATABASE_URL=$env:DATABASE_URL; npx.cmd vitest run tests/schema-finance.test.ts`
  - Expected: schema-finance PASS, 12?/13 migraciones up to date (13 con esta migración), sin pendientes.
- [ ] **Step 5: Commit**
  - `git add backend/prisma/schema.prisma backend/prisma/migrations/20261220130000_payroll_run_branch/migration.sql backend/tests/schema-finance.test.ts`
  - `git commit -m "feat(payroll): scope payroll runs by branch and period"`

---

### Task 2: Servicio, rutas y asiento de planilla

**Files:**
- Create: `backend/src/services/payroll.service.ts`
- Create: `backend/src/routes/payrollRun.routes.ts`
- Modify: `backend/src/app.ts`
- Create: `backend/tests/db/payroll-routes.test.ts`

**Interfaces:**
- Consumes: `PayrollRun`/`PayrollItem`/`PayrollConfig`/`EmployeeProfile`/`EmployeeReceivable`, `calculateInss`, `calculateIrMonthly` de `mitrab.service.ts`, `postJournalEntryInTransaction`, `assertBranchAccess`, `roundHalfUp`/`toDecimal`.
- Produces:
  - `createPayrollRun(prisma, auth, input: { branchId?: string; periodCode: string; commissions?: {employeeId: string; amountNio: string|number}[]; otherDeductions?: {employeeId: string; amountNio: string|number}[] }) -> Promise<{ run: SerializedPayrollRun; replayed: false }>`
  - `listPayrollRuns(prisma, auth, query: { branchId?: string; periodCode?: string }) -> Promise<SerializedPayrollRun[]>`
  - `getPayrollRun(prisma, auth, id: string) -> Promise<SerializedPayrollRun>`
  - `serializePayrollRun(row)` -> `{ id, branchId, periodCode, startDate, endDate, totalGrossNio, totalNetNio, totalInssEmpNio, totalInssPatNio, totalInatecNio, totalIrNio, journalEntryId, postedById, createdAt, items: [{ id, employeeId, employeeName, baseSalaryNio, commissionsNio, grossIncomeNio, inssEmployeeNio, irTaxNio, employeeReceivableDeductionNio, otherDeductionsNio, netPayNio, inssEmployerNio, inatecNio, vacationProvNio, aguinaldoProvNio, severanceProvNio }] }` con montos `x.xx`. Incluir en consultas `branch` y `items.employee.user` para `employeeName` (`user.fullName`).
  - Router `createPayrollRunRouter(deps)` montado en `/api/v1/hr/payroll-runs` dentro de `if (locals.jwtSecret)`: `GET /` (`ADMIN`,`CONTADOR`), `GET /:id` (`ADMIN`,`CONTADOR`), `POST /` (`ADMIN`,`CONTADOR`), con `POST /` respondiendo `201` JSON `{ run, replayed: false }`.

**Reglas de cálculo exactas:**
- `periodCode` regex `^\d{4}-(0[1-9]|1[0-2])$`; `startDate = primer día del mes`, `endDate = último día del mes`.
- Config: `payrollConfig.findFirst({ where: { isActive: true, effectiveFrom: { lte: endDate } }, orderBy: { effectiveFrom: 'desc' } })`; ausente -> `422 PAYROLL_CONFIG_MISSING`.
- Empleados elegibles: `branchId`, `hireDate <= endDate`, `(terminationDate == null || terminationDate >= startDate)`; sin empleados -> `422 PAYROLL_NO_EMPLOYEES`.
- Comisiones/otras deducciones: cada `employeeId` debe pertenecer a empleados elegibles; duplicados o ajeno -> `422 PAYROLL_EMPLOYEE_INVALID`. `amountNio` comisión >= 0, deducción > 0 con máximo 2 decimales; Zod rechaza formato.
- Por empleado:
  - `grossIncomeNio = roundHalfUp(baseSalaryNio + commissionsNio)`
  - `inss = calculateInss({ grossNio: grossIncomeNio, config })`; usar `employeeNio`, `employerNio`, `inatecNio`.
  - `irTaxNio = calculateIrMonthly({ grossNio: grossIncomeNio, config })` (incluye comisiones en bruto).
  - `otherDeductionsNio = suma de deducciones del empleado`; si `otherDeductionsNio > grossIncomeNio - inss.employeeNio - irTaxNio` -> `422 PAYROLL_DEDUCTIONS_EXCEED_NET`.
  - Provisión mensual: `vacationProvNio = roundHalfUp(grossIncomeNio * vacationDaysPerMo / 30)`, `aguinaldoProvNio = roundHalfUp(grossIncomeNio * aguinaldoMonthlyPct)`, `severanceProvNio = roundHalfUp(grossIncomeNio / 12)`. Marcas provisionales CPA en QA; no modificar `mitrab.service.ts`.
  - CxC `1103.02`: tomar `employeeReceivable` `OPEN` del empleado en la sucursal orden `createdAt asc, id asc`; presupuesto neto = `gross - inssEmp - ir - otherDeductions`; recorrer y liquidar completas mientras `amountNio <= remainingBudget`; si una no cabe, saltarla (no deducir parcial). `employeeReceivableDeductionNio` = suma liquidada.
  - `netPayNio = roundHalfUp(grossIncomeNio - inss.employeeNio - irTaxNio - otherDeductionsNio - employeeReceivableDeductionNio)` (>= 0 garantizado).
- Totales run: sumas `totalGrossNio`, `totalNetNio`, `totalInssEmpNio`, `totalInssPatNio`, `totalInatecNio`, `totalIrNio`.
- Transacción:
  - Advisory lock `$executeRaw` con `SELECT pg_advisory_xact_lock(hashtext($1))`, key `payroll-run:${branchId}:${periodCode}`.
  - Si existe `PayrollRun` para `(branchId, periodCode)` -> `409 PAYROLL_RUN_ALREADY_EXISTS`.
  - Crear run + items anidados.
  - Asiento `sourceModule: 'PAYROLL'`, `sourceId: run.id`, `branchId`, `createdById: auth.userId`, `entryDate: endDate`, `description: \`Planilla ${periodCode} ${branch.code}\``:
    - Dr `5201.02` = `totalGrossNio` (memo `Sueldos ${periodCode}`)
    - Dr `5201.03` = `totalInssPatNio + totalInatecNio` (memo `Cuota patronal ${periodCode}`)
    - Dr `5201.04` = sum `vacationProvNio + aguinaldoProvNio + severanceProvNio` (memo `Provisiones laborales ${periodCode}`)
    - Cr `2104.01` = `totalNetNio` (memo `Nómina neta por pagar`)
    - Cr `2104.02` = `totalInssEmpNio + totalIrNio + totalInssPatNio + totalInatecNio + sumaOtherDeductions` (memo `Retenciones y deducciones por pagar`)
    - Cr `2105.01` = sum `vacationProvNio`; Cr `2105.02` = sum `aguinaldoProvNio`; Cr `2105.03` = sum `severanceProvNio` (si > 0)
    - Cr `1103.02` = sum `employeeReceivableDeductionNio` (si > 0; memo `Deducción CxC empleados ${periodCode}`)
  - Si `employeeReceivableDeductionNio > 0`, actualizar las `EmployeeReceivable` liquidadas: `status: 'SETTLED'`, `settlementJournalEntryId: journalEntry.id`, `settlementCashSessionId: null`, `settledMethod: 'PAYROLL_DEDUCTION'`, `settledAt: new Date()`.
  - Actualizar `PayrollRun.journalEntryId`.
  - Auditoría `PAYROLL_RUN_POSTED` con metadata `{ payrollRunId, branchId, periodCode, gross, net, itemsCount, journalEntryId }`.

- [ ] **Step 1: Escribir tests fallidos en `payroll-routes.test.ts`**
  - Helpers propios: `makeBranch`, `makeUser(role)` + `EmployeeProfile` (hireDate `2023-01-01`, baseSalary `20000.00`), `tokenFor`, cleanup FK-safe con `session_replication_role = replica`.
  - Test 1 `emits monthly payroll with matrix #7 journal`: sucursal, usuario `CONTADOR`, empleado salario `20000.00`; `POST /api/v1/hr/payroll-runs` `{ periodCode: '2026-11' }` -> `201`; totales `totalGrossNio '20000.00'`, `totalNetNio '16963.33'`, `totalInssEmpNio '1400.00'`, `totalInssPatNio '4300.00'`, `totalInatecNio '400.00'`, `totalIrNio '1636.67'`; item valores INSS/IR/provisiones `vacationProvNio '1666.67'`, `aguinaldoProvNio '1666.00'`, `severanceProvNio '1666.67'`, `netPayNio '16963.33'`; `journalEntryId` no nulo; consultar `JournalEntry` `PAYROLL` balanceado con líneas Dr `5201.02` 20000, Dr `5201.03` 4700, Dr `5201.04` 4999.34, Cr `2104.01` 16963.33, Cr `2104.02` 7736.67, Cr `2105.01` 1666.67, Cr `2105.02` 1666.00, Cr `2105.03` 1666.67; débito total == crédito total; audit `PAYROLL_RUN_POSTED`.
  - Test 2 `includes commissions in gross and IR calculation`: comisiones `5000.00` -> gross `25000.00`, inssEmp `1750.00`, inssPat `5375.00`, inatec `500.00`, irTax `2566.67`, net `20683.33`; provisiones vac `2083.33`, agu `2082.50`, sev `2083.33`; asiento balanceado.
  - Test 3 `deducts other deductions and settles employee receivables`: otherDeduction `500.00` + EmployeeReceivable OPEN `1000.00`; item `otherDeductionsNio '500.00'`, `employeeReceivableDeductionNio '1000.00'`, `netPayNio '15463.33'`; receivable `SETTLED`, `settlementJournalEntryId == journalEntryId`, `settledMethod 'PAYROLL_DEDUCTION'`; asiento incluye Cr `1103.02` 1000 y Cr `2104.02` 8236.67; balanceado.
  - Test 4 `rejects deductions exceeding available net`: otherDeduction `20000.00` -> `422 PAYROLL_DEDUCTIONS_EXCEED_NET`, sin run/journal/receivable.
  - Test 5 `rejects duplicate payroll run for same branch and period`: segundo POST -> `409 PAYROLL_RUN_ALREADY_EXISTS`, solo un run y un asiento; otro branch/period sí funciona.
  - Test 6 `rejects when config missing and when accounting period closed`: borrar/desactivar config -> `422 PAYROLL_CONFIG_MISSING`; luego config activa + `AccountingPeriod` periodo `202611` `CLOSED` -> `422 ACCOUNTING_PERIOD_CLOSED`, run/items/asiento/receivable sin cambios.
  - Test 7 `enforces branch RBAC and roles`: `CAJERO` -> `403 FORBIDDEN`; `CONTADOR` sin acceso a branchId -> `403 BRANCH_FORBIDDEN`; `ADMIN` de otra sucursal puede consultar con `branchId`; `GET /` filtra por sucursal y `GET /:id` ajeno da `403/404` según `assertBranchAccess`.
  - Test 8 `rejects invalid employee adjustment and non-month period`: `periodCode '2026-13'` -> `400`; employeeId de otra sucursal -> `422 PAYROLL_EMPLOYEE_INVALID`.
- [ ] **Step 2: Ejecutar y ver fallo**
  - Run: `cd backend; $env:TEST_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:55432/paqueteria_erp_test'; npx.cmd vitest run tests/db/payroll-routes.test.ts`
  - Expected: FAIL por rutas/servicio inexistentes; tests existentes no aplican.
- [ ] **Step 3: Implementar `payroll.service.ts`, `payrollRun.routes.ts` y montaje en `app.ts`**
  - Seguir patrones de `payable.service.ts`/`payable.routes.ts` (`HttpError`, `parseBody`, Zod `.strict()`, `assertBranchAccess`, `$transaction`).
  - Rutas Zod:
    - POST body: `{ branchId: z.string().trim().min(1).max(64).optional(), periodCode: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), commissions: z.array(z.object({ employeeId: z.string().trim().min(1), amountNio: moneyNonNegative })).max(500).optional(), otherDeductions: z.array(z.object({ employeeId: z.string().trim().min(1), amountNio: moneyPositive })).max(500).optional() }`. `money` acepta string/número con regex `^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$`; `moneyPositive` refina `> 0`.
    - GET list query `{ branchId?, periodCode? }`; `GET /:id` param string.
  - `branchId = input.branchId ?? auth.branchId`; `assertBranchAccess(auth, branchId)`; roles `ADMIN`,`CONTADOR`.
  - `GET /:id`: 404 `PAYROLL_RUN_NOT_FOUND`; branch check con `assertBranchAccess(auth, run.branchId)` antes de devolver.
  - List: limit 100, order `periodCode desc, createdAt desc`.
- [ ] **Step 4: Verificar**
  - Run: `cd backend; $env:TEST_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:55432/paqueteria_erp_test'; npx.cmd vitest run tests/db/payroll-routes.test.ts tests/db/hr-routes.test.ts; npm.cmd run typecheck`
  - Expected: nuevos tests PASS, HR existentes PASS, typecheck OK.
- [ ] **Step 5: Commit**
  - `git add backend/src/services/payroll.service.ts backend/src/routes/payrollRun.routes.ts backend/src/app.ts backend/tests/db/payroll-routes.test.ts`
  - `git commit -m "feat(payroll): emit monthly payroll runs with accounting entry"`

---

### Task 3: Boleta PDF de planilla

**Files:**
- Modify: `backend/src/services/pdf.service.ts`
- Modify: `backend/src/routes/payrollRun.routes.ts`
- Modify: `backend/tests/db/payroll-routes.test.ts`

**Interfaces:**
- Consumes: `PayrollRun`/`PayrollItem` serializados y `Branch`/`EmployeeProfile` (nombre).
- Produces: `generatePayslipPdf(input: PayslipPdfInput): Promise<Buffer>` y `GET /api/v1/hr/payroll-runs/:id/items/:itemId/payslip.pdf` (roles `ADMIN`,`CONTADOR`), headers `Content-Type: application/pdf`, `Content-Disposition: inline; filename="boleta-<periodCode>-<itemId>.pdf"`.
- `PayslipPdfInput`: `{ brandName?: string; branch: { code: string; name: string }; periodCode: string; startDate: string; endDate: string; employee: { id: string; fullName: string; nationalId?: string | null; inssNumber?: string | null; jobTitle?: string | null }; item: SerializedPayrollItem; totals: { gross: string; net: string; employer: string; provisions: string } }`.
- El PDF Carta incluye marca, `Boleta de pago interna — no es factura electrónica DGI`, sucursal, período, empleado, salario base, comisiones, bruto, deducciones INSS/IR/otras/CxC, neto, aportes patronales INSS/INATEC y provisiones; sin secretos ni cuentas bancarias.

- [ ] **Step 1: Agregar test fallido en `payroll-routes.test.ts`**
  - Crear run válido; `GET /api/v1/hr/payroll-runs/:id/items/:itemId/payslip.pdf` con token `CONTADOR` -> 200, `content-type` contiene `application/pdf`, `content-disposition` contiene `attachment|inline; filename=`, cuerpo empieza con `%PDF-` y longitud > 1000; ítem ajeno o run de sucursal ajena -> 403/404 sin filtrar datos; `CAJERO` -> 403.
- [ ] **Step 2: Ejecutar y ver fallo**
  - Run: `cd backend; $env:TEST_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:55432/paqueteria_erp_test'; npx.cmd vitest run tests/db/payroll-routes.test.ts`
  - Expected: FAIL (ruta 404).
- [ ] **Step 3: Implementar `generatePayslipPdf` y handler**
  - Reutilizar `PDFDocument`, `drawCompanyLogo`, `roundHalfUp`/formato de dinero y patrón de `generateShipmentPdf`; no modificar `generateShipmentPdf`.
  - Handler carga run + item + branch + employee (incluir `employee.user.fullName`); verifica `item.payrollRunId === id` (404 `PAYROLL_ITEM_NOT_FOUND`), `assertBranchAccess(auth, run.branchId)`; genera buffer y responde con headers; errores vía `asyncHandler`.
- [ ] **Step 4: Verificar**
  - Run: `cd backend; $env:TEST_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:55432/paqueteria_erp_test'; npx.cmd vitest run tests/db/payroll-routes.test.ts; npm.cmd run typecheck`
  - Expected: PASS.
- [ ] **Step 5: Commit**
  - `git add backend/src/services/pdf.service.ts backend/src/routes/payrollRun.routes.ts backend/tests/db/payroll-routes.test.ts`
  - `git commit -m "feat(payroll): generate internal payslip PDFs"`

---

### Task 4: API frontend de planilla

**Files:**
- Modify: `frontend/src/api.ts`
- Modify: `frontend/src/api.test.ts`

**Interfaces:**
- Produce types: `PayrollRunItem { id, employeeId, employeeName, baseSalaryNio, commissionsNio, grossIncomeNio, inssEmployeeNio, irTaxNio, employeeReceivableDeductionNio, otherDeductionsNio, netPayNio, inssEmployerNio, inatecNio, vacationProvNio, aguinaldoProvNio, severanceProvNio }`; `PayrollRun { id, branchId, periodCode, startDate, endDate, totalGrossNio, totalNetNio, totalInssEmpNio, totalInssPatNio, totalInatecNio, totalIrNio, journalEntryId: string | null, postedById, createdAt, items: PayrollRunItem[] }`; `PayrollAdjustmentInput { employeeId: string; amountNio: string }`; `CreatePayrollRunInput { branchId?: string; periodCode: string; commissions?: PayrollAdjustmentInput[]; otherDeductions?: PayrollAdjustmentInput[] }`.
- Produce methods: `listPayrollRuns(token, query?: {branchId?: string; periodCode?: string}): Promise<PayrollRun[]>` -> GET `/api/v1/hr/payroll-runs`; `getPayrollRun(token, id): Promise<PayrollRun>` -> GET `/api/v1/hr/payroll-runs/:id`; `createPayrollRun(token, input): Promise<{ run: PayrollRun; replayed: boolean }>` -> POST `/api/v1/hr/payroll-runs`; `downloadPayrollPayslip(token, runId, itemId): Promise<Blob>` -> GET `/api/v1/hr/payroll-runs/:runId/items/:itemId/payslip.pdf` con Bearer y `Blob`.

- [ ] **Step 1: Agregar tests fallidos en `api.test.ts`**
  - List con query `branchId`, `periodCode`; POST envía JSON y Authorization; GET payslip usa URL correcta y devuelve Blob (mock fetch con `new Response(new Blob(['%PDF-1.3'], {type:'application/pdf'}))` o similar).
- [ ] **Step 2: Ejecutar y ver fallo**
  - Run: `cd frontend; npm.cmd test -- --run src/api.test.ts`
  - Expected: FAIL por métodos ausentes.
- [ ] **Step 3: Implementar tipos y métodos en `api.ts`**
  - Seguir estilo existente de `buildQuery`/URLSearchParams y fetch con Bearer; no tocar métodos existentes.
- [ ] **Step 4: Verificar**
  - Run: `cd frontend; npm.cmd test -- --run src/api.test.ts; npm.cmd run build`
  - Expected: PASS y build OK.
- [ ] **Step 5: Commit**
  - `git add frontend/src/api.ts frontend/src/api.test.ts`
  - `git commit -m "feat(payroll): add frontend payroll API types"`

---

### Task 5: Pestaña Planilla en `HrView`

**Files:**
- Modify: `frontend/src/views/HrView.tsx`
- Test: agregar pruebas si existe patrón (`frontend/src/**/*.test.ts`); si no, verificar build y documentar. No crear componente extra salvo que el archivo crezca demasiado; puede crearse `frontend/src/views/PayrollPanel.tsx` si se mantiene el patrón.

**Interfaces:**
- Consumes: métodos Task 4, `listEmployees`, `formatMoney`, `formatDate`, `Modal`, `Icon`, `describeError`, `ApiError`.
- Produce: tab `payroll` visible solo para `ADMIN` y `CONTADOR`, etiqueta `Planilla`; lista de runs con período, sucursal, bruto, neto, INSS, IR, acciones `Ver`/`Boleta`; modal `Emitir planilla` y detalle de run.

- [ ] **Step 1: Implementar tab y carga de planilla**
  - Extender `type Tab` con `'payroll'`; tab visible si `isSupervisor`; cargar `listPayrollRuns(token, { branchId })` al entrar/refrescar; manejo de 401 con `onUnauthorized`, errores con `describeError` y `ERROR_MESSAGES` (agregar `PAYROLL_RUN_ALREADY_EXISTS`, `PAYROLL_NO_EMPLOYEES`, `PAYROLL_EMPLOYEE_INVALID`, `PAYROLL_DEDUCTIONS_EXCEED_NET`, `PAYROLL_CONFIG_MISSING`, `ACCOUNTING_PERIOD_CLOSED` si faltan).
- [ ] **Step 2: Modal Emitir planilla**
  - Campo período `YYYY-MM` por defecto mes actual (`nicaraguaTodayDateOnly().slice(0,7)`); secciones opcionales de comisiones y otras deducciones: fila empleado (select de `employees` de la sucursal) + monto > 0 + botón agregar/quitar; puede haber múltiples filas por empleado en deducciones? Enviar comisiones/otherDeductions arrays; validar que no queden filas incompletas; botón `Emitir` deshabilitado mientras envía.
  - Enviar `createPayrollRun(token, { branchId, periodCode, commissions: rowsCommissions, otherDeductions: rowsDeductions })`; en éxito usar `result.run`, cerrar modal, recargar lista y abrir detalle del run; en error mostrar mensaje mapeado sin cerrar.
- [ ] **Step 3: Detalle y boletas**
  - Modal/tabla con totales del run y tabla de items (empleado, base, comisiones, bruto, INSS, IR, otras deducciones, CxC, neto); botón `Descargar boleta` por item: `downloadPayrollPayslip(token, run.id, item.id)` -> `URL.createObjectURL(blob)` + `<a download="boleta-${periodCode}-${employeeName}.pdf">` click + revoke; errores mostrados con `describeError`.
  - Mantener pestañas existentes y no alterar lógica de asistencia/permisos/beneficios.
- [ ] **Step 4: Verificar**
  - Run: `cd frontend; npm.cmd test -- --run; npm.cmd run build`
  - Expected: tests PASS, build OK; agregar test de render/servicios si el repo tiene infraestructura (si no, documentar cobertura vía API tests y build).
- [ ] **Step 5: Commit**
  - `git add frontend/src/views/HrView.tsx frontend/src/views/PayrollPanel.tsx` (si se crea) y tests nuevos si existen
  - `git commit -m "feat(payroll): add monthly payroll tab and payslip downloads"`

---

### Task 6: Verificación completa, QA y cierre

**Files:**
- Create: `docs/qa/cierre-fase2-payroll-2026-12-20.md`

**Interfaces:**
- Produce evidencia de suite completa backend/frontend, builds, Prisma y check-safe-tracked; documenta parámetros provisionales CPA/AUD-018 y pendientes externos (DGI, confirmación CPA/legal); no despliega a producción.

- [ ] **Step 1: Ejecutar verificación completa (con `TEST_DATABASE_URL` y `DATABASE_URL` apuntando a test DB)**
  - `cd backend; npx.cmd vitest run; npm.cmd run typecheck; npm.cmd run build; npx.cmd prisma validate; npx.cmd prisma migrate status` (esperado: suite completa PASS, 13 migraciones up to date).
  - `cd frontend; npm.cmd test -- --run; npm.cmd run build`.
  - `node scripts/check-safe-tracked.mjs` (PASS, sin archivos sensibles).
- [ ] **Step 2: Escribir QA `docs/qa/cierre-fase2-payroll-2026-12-20.md`**
  - Alcance; fórmulas INSS/IR/provisiones config; asiento matriz #7 con líneas incluidas `1103.02` y otras deducciones a `2104.02`; endpoints `/api/v1/hr/payroll-runs` y boleta; RBAC por sucursal; resultados exactos de tests/build/migración/check-safe-tracked; pendientes CPA/legal AUD-018 (techos, salario mínimo, ausencias/subsidios, vacaciones/13vo/Art.45, validez de cuentas provisionales); sin secretos.
- [ ] **Step 3: Commit**
  - `git add docs/qa/cierre-fase2-payroll-2026-12-20.md`
  - `git commit -m "docs(payroll): record phase 2 payroll verification"`
