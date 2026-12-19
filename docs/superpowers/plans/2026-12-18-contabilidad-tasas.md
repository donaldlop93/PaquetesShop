# Motor Contable y Tasas de Cambio (T08–T09) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implementar el motor contable `postJournalEntry` (período automático, residuo `5301.02`, asientos manuales y reversión inmutable) y la gestión de tasas de cambio con Soft-Guard (`rateStaleAlert`).

**Architecture:** Servicios de dominio en `backend/src/services/` que reciben `PrismaClient` o `Prisma.TransactionClient`; rutas Express con Zod, JWT/RBAC existente y auditoría `writeAuditLog`. Los triggers SQL de la migración inicial siguen siendo la última línea de defensa. Fechas contables se calculan en zona horaria `America/Managua` para el “hoy” de tasas y con fechas UTC puras (`@db.Date`) para períodos.

**Tech Stack:** Node 22, TypeScript 5.9, Express 4, Prisma 6, PostgreSQL 16, Zod, decimal.js, Vitest, Supertest.

**Spec:** `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md`, `docs/spec/REQUERIMIENTOS_TECNICOS_COMPLETOS.md` (§3.3, §5, §8, endpoints de Tasas/Contabilidad).

## Global Constraints

- Moneda funcional `NIO`, `Decimal(14,2)`, `ROUND_HALF_UP`; usar `backend/src/utils/decimal.ts`.
- Tolerancia de ajuste por redondeo `<= C$ 0.05` hacia `5301.02`; diferencia mayor se rechaza con `422`.
- `JournalEntry`/`JournalLine` inmutables; correcciones solo por contra-asiento. No modificar triggers ni esquema.
- Período contable `YYYY-MM`; auto-apertura `OPEN` si no existe; período `CLOSED` rechaza asientos nuevos con `422 ACCOUNTING_PERIOD_CLOSED`. La reversión de un asiento de período cerrado crea el contra-asiento en un período abierto y luego marca el original `REVERSED` (trigger existente lo permite).
- Soft-Guard de tasa: última `rateDate <= hoy` con `rateStaleAlert=true` si no es de hoy; nunca bloquear por tasa desactualizada.
- RBAC: `POST/PATCH` contabilidad y tasas solo `ADMIN`/`CONTADOR`; `GET /exchange-rates/today` cualquier autenticado; sucursal validada con `assertBranchAccess`.
- Errores de dominio con `HttpError(status, code)`; validación de body con Zod (`400 VALIDATION_ERROR`).
- La auditoría siempre dentro de la misma transacción que el cambio.
- Ningún secreto ni dato real en tests; tests DB usan `TEST_DATABASE_URL`.

## Review Focus

- Asiento con una sola línea o líneas en ambos lados (debe rechazarse, `400`/`422`, nunca romper constraint SQL como 500).
- Imbalance exactamente `0.05` (se ajusta) vs `0.06` (se rechaza); suma en `Decimal`, no float.
- Concurrencia de dos asientos en el mismo período: números únicos y ambos comprometidos.
- Reversión de asiento en período cerrado: contra-asiento en período abierto, original `REVERSED` una sola vez; segundo intento rechazado.
- Tasa con fila futura únicamente o sin filas: nunca usar fecha futura; sin tasa devolver `404 EXCHANGE_RATE_NOT_FOUND`; día exacto no marca stale.

---

### Task 1: Utilidades de fecha contable y período

**Files:**
- Create: `backend/src/utils/accounting-date.ts`
- Create: `backend/tests/accounting-date.test.ts`

**Interfaces:**
- Produces:
  - `NICARAGUA_TIME_ZONE = 'America/Managua'`
  - `isDateOnlyString(value: string): boolean`
  - `dateOnlyToUtcDate(value: string): Date` (YYYY-MM-DD → UTC midnight; lanza `RangeError` si inválida)
  - `formatDateOnly(date: Date): string` (componentes UTC `YYYY-MM-DD`)
  - `nicaraguaToday(now?: Date): string` (`YYYY-MM-DD` en `America/Managua`)
  - `periodCodeFor(entryDate: Date): string` (`YYYY-MM` usando componentes UTC)
  - `periodBounds(periodCode: string): { startDate: Date; endDate: Date }` (primer y último día UTC del mes)

- [ ] **Step 1:** Escribir `accounting-date.test.ts` con casos: fecha válida/ inválida (`2026-02-30`), `formatDateOnly`/`dateOnlyToUtcDate` ida y vuelta, `nicaraguaToday(new Date('2026-12-19T05:30:00Z')) === '2026-12-18'`, `periodCodeFor(new Date('2026-12-31T23:59:59Z')) === '2026-12'`, `periodBounds('2026-02')` → `2026-02-01`/`2026-02-28` y año bisiesto `2024-02-29`.
- [ ] **Step 2:** Ejecutar `npm.cmd --workspace backend test -- accounting-date.test.ts`; esperar FAIL por módulo inexistente.
- [ ] **Step 3:** Implementar utilidades con validación real de calendario (comparar componentes UTC reconstruidos; no confiar en `Date.parse`).
- [ ] **Step 4:** Ejecutar test; esperar PASS.
- [ ] **Step 5:** Commit `feat: add accounting date and period helpers`.

---

### Task 2: Servicio `postJournalEntry`

**Files:**
- Create: `backend/src/services/accounting.service.ts`
- Create: `backend/tests/db/accounting-service.test.ts`

**Interfaces:**
- Produces:
  - `type AccountingDb = PrismaClient | Prisma.TransactionClient`
  - `interface JournalLineInput { accountCode: string; debitBase?: Decimal.Value; creditBase?: Decimal.Value; currency?: Currency; amountOriginal?: Decimal.Value; exchangeRate?: Decimal.Value; employeeId?: string | null; memo?: string | null }`
  - `interface PostJournalEntryInput { entryDate: Date | string; branchId: string; sourceModule: string; sourceId: string; description: string; createdById: string; lines: JournalLineInput[] }`
  - `postJournalEntry(prisma: PrismaClient, input: PostJournalEntryInput): Promise<JournalEntryWithLines>` (abre `prisma.$transaction`)
  - `postJournalEntryInTransaction(tx: Prisma.TransactionClient, input: PostJournalEntryInput): Promise<JournalEntryWithLines>`
  - `reverseJournalEntry(prisma: PrismaClient, entryId: string, input: { createdById: string; entryDate?: Date | string; description?: string }): Promise<{ original: JournalEntryWithLines; reversal: JournalEntryWithLines }>`
  - `serializeJournalEntry(entry: JournalEntryWithLines)`
  - Códigos de error: `VALIDATION_ERROR` (400), `UNBALANCED_ENTRY` (422), `ACCOUNTING_PERIOD_CLOSED` (422), `INVALID_ACCOUNT` (422), `JOURNAL_ENTRY_NOT_FOUND` (404), `JOURNAL_ENTRY_ALREADY_REVERSED` (409), `JOURNAL_ENTRY_NOT_POSTED` (422).

- [ ] **Step 1:** Escribir tests de integración contra PostgreSQL:
  - Auto-apertura de período `YYYY-MM` y creación con exactamente 2 líneas cuadradas (`1101.01` debe / `4101.02` haber) devuelve `status POSTED`, `periodCode`, `entryNumber` con patrón `AS-YYYYMM-0001`.
  - Imbalance `0.05` agrega línea a `5301.02` en lado contrario y cuadra exacto; imbalance `0.06` lanza `UNBALANCED_ENTRY`.
  - Una línea, importe cero en ambos lados, débito y crédito simultáneos, o cuenta inexistente/inactiva → error de validación sin persistir asiento (contar filas antes/después).
  - Período `CLOSED` → `ACCOUNTING_PERIOD_CLOSED` y sin persistencia.
  - Números correlativos bajo dos llamadas concurrentes `Promise.all` en el mismo período: ambos PASS, `entryNumber` distintos.
  - `reverseJournalEntry` invierte débito/haber, conserva cuentas/empleado/moneda, marca original `REVERSED` con `reversedByEntryId`; segundo intento `JOURNAL_ENTRY_ALREADY_REVERSED`.
  - Reversión con original en período `CLOSED` y fecha de contra-asiento en un período `OPEN`: permitida; contra-asiento en período abierto.
  - Limpieza en `afterEach` con `SET session_replication_role = 'replica'` sobre conexión `pg` para borrar solo líneas/asientos/auditorías creados y períodos de prueba si quedaron vacíos.
- [ ] **Step 2:** Ejecutar `npm.cmd --workspace backend test -- db/accounting-service.test.ts`; esperar FAIL por módulo inexistente.
- [ ] **Step 3:** Implementar:
  - Dentro de `postJournalEntryInTransaction`: convertir `entryDate` a fecha UTC pura; `periodCode`; `upsert` de `AccountingPeriod` (`OPEN`) con `periodBounds`; si existía `CLOSED` lanzar `ACCOUNTING_PERIOD_CLOSED`.
  - Validar líneas (mínimo 2; `debit` y `credit` no negativos; exactamente un lado > 0; cuenta existe, activa y `isPostable`; `currency` default `NIO`; `amountOriginal` default `debit+credit`; `exchangeRate` default `1` y > 0).
  - Sumar débitos y créditos con `Decimal`; diferencia `abs <= 0.05` y > 0 → agregar línea de ajuste a `5301.02` (crédito si débitos > créditos; débito si créditos > débitos) con `memo = 'Ajuste por redondeo monetario'`; diferencia > 0.05 → `UNBALANCED_ENTRY`.
  - Adquirir `pg_advisory_xact_lock(hashtext('journal-entry:' || periodCode))`, contar asientos del período, generar `AS-${periodCode compacto}-${String(next).padStart(4,'0')}` (compacto = `YYYYMM`).
  - Crear `JournalEntry` y luego `JournalLine[]` con `createMany` o create secuencial dentro de la misma transacción (trigger exige mismo `txid` y período `OPEN`).
  - `reverseJournalEntry`: cargar original con líneas; verificar `status === 'POSTED'`; crear contra-asiento con fecha por defecto `nicaraguaToday()` (período destino puede ser abierto distinto), `sourceModule` original, `sourceId = original.id`, descripción `Reversión: <descripción original>` o la indicada; líneas con débito/haber intercambiados y mismos datos; luego `update` original a `REVERSED` + `reversedByEntryId = reversal.id` dentro de la misma transacción; auditar `JOURNAL_ENTRY_REVERSED` con `writeAuditLog`.
- [ ] **Step 4:** Ejecutar test; esperar PASS y typecheck OK.
- [ ] **Step 5:** Commit `feat: add immutable journal posting and reversal service`.

---

### Task 3: Rutas de asientos contables

**Files:**
- Create: `backend/src/routes/journal.routes.ts`
- Create: `backend/tests/db/journal-routes.test.ts`
- Modify: `backend/src/app.ts` (montar `/api/v1/journal-entries`)

**Interfaces:**
- Consumes: `postJournalEntry`, `reverseJournalEntry`, `serializeJournalEntry`.
- Produces:
  - `POST /api/v1/journal-entries` (`ADMIN`,`CONTADOR`): body `{ entryDate: 'YYYY-MM-DD', branchId, description, lines: [{ accountCode, debitBase?, creditBase?, currency?, amountOriginal?, exchangeRate?, employeeId?, memo? }] }` → `201 { journalEntry }`. `sourceModule='MANUAL'`, `sourceId=entry.id` no disponible antes: usar `sourceId = <uuid>` generado en ruta; `createdById = req.auth.userId`.
  - `POST /api/v1/journal-entries/:id/reverse` (`ADMIN`,`CONTADOR`): body opcional `{ entryDate?: 'YYYY-MM-DD', description? }` → `200 { original, reversal }`.
  - `GET /api/v1/journal-entries/:id` (`ADMIN`,`CONTADOR`): devuelve `{ journalEntry }` con líneas; `404 JOURNAL_ENTRY_NOT_FOUND`.
  - `assertBranchAccess` para `branchId` del body y del asiento original en reverse/get.

- [ ] **Step 1:** Escribir tests de rutas: `CAJERO` y `OPERADOR_BODEGA` reciben `403` en POST/reverse; `CONTADOR` con sucursal asignada crea asiento 201 y GET lo devuelve; `CONTADOR` sin acceso a sucursal recibe `403 BRANCH_FORBIDDEN`; body inválido `400`; asiento descuadrado `>0.05` `422 UNBALANCED_ENTRY`; reverse `200` con original `REVERSED`; segundo reverse `409`; `GET` inexistente `404`; `ADMIN` puede operar en cualquier sucursal activa.
- [ ] **Step 2:** Ejecutar tests; esperar FAIL 404 por rutas ausentes.
- [ ] **Step 3:** Implementar router con Zod (`dateOnly` string validada con `isDateOnlyString`, `lines.min(2)`, strings/numbers para montos convertibles, `currency` enum opcional), `requireAuth` + `requireRole('ADMIN','CONTADOR')`; montar en `app.ts` cuando `locals.jwtSecret`.
- [ ] **Step 4:** Ejecutar suite completa backend + typecheck; esperar PASS.
- [ ] **Step 5:** Commit `feat: expose manual journal entry and reversal endpoints`.

---

### Task 4: Tasas de cambio y Soft-Guard

**Files:**
- Create: `backend/src/services/exchangeRate.service.ts`
- Create: `backend/src/routes/exchangeRate.routes.ts`
- Create: `backend/tests/db/exchange-rate.test.ts`
- Create: `backend/tests/db/exchange-rate-routes.test.ts`
- Modify: `backend/src/app.ts` (montar `/api/v1/exchange-rates`)

**Interfaces:**
- Produces:
  - `upsertExchangeRate(prisma, input: { rateDate: string; officialRate: Decimal.Value; buyRate: Decimal.Value; sellRate: Decimal.Value; source?: string; createdById: string; actorUserId: string; ipAddress?: string | null })`
  - `getCurrentExchangeRate(db, now?: Date): Promise<{ exchangeRate: ExchangeRate; rateStaleAlert: boolean } | null>` (última `rateDate <= nicaraguaToday(now)`)
  - `serializeExchangeRate(rate)` → `{ id, rateDate: 'YYYY-MM-DD', officialRate: '36.6243', buyRate, sellRate, source, createdById, createdAt }`
  - `POST /api/v1/exchange-rates` (`ADMIN`,`CONTADOR`) body `{ rateDate, officialRate, buyRate, sellRate, source? }`; upsert por fecha; `201` si creó, `200` si actualizó; audita `EXCHANGE_RATE_CREATED`/`EXCHANGE_RATE_UPDATED` con valores en metadata.
  - `GET /api/v1/exchange-rates/today` (cualquier autenticado) → `200 { exchangeRate, rateStaleAlert }`; sin filas vigentes → `404 EXCHANGE_RATE_NOT_FOUND`.
  - `GET /api/v1/exchange-rates` (`ADMIN`,`CONTADOR`) → `200 { exchangeRates: [...] }` ordenadas `rateDate desc`, máximo 60.

- [ ] **Step 1:** Escribir tests de servicio/rutas:
  - Upsert inserta y actualiza misma fecha (mismo `id`, cambio de tasas, auditoría UPDATE), tasas con 4 decimales se conservan; valores `<=0` o fecha inválida → `400`.
  - Soft-Guard: con tasas 2026-01-01 y 2026-12-18, `getCurrentExchangeRate(db, new Date('2026-12-19T05:30:00Z'))` (hoy Nicaragua 2026-12-18) devuelve la del 18 con `rateStaleAlert=false`; con `now` 2026-12-20 devuelve la del 18 con `rateStaleAlert=true`; una fila futura 2026-12-30 no se elige para el 19.
  - Sin filas vigentes (solo futura o ninguna) → `null` / `404 EXCHANGE_RATE_NOT_FOUND`.
  - RBAC: `CAJERO` puede `GET /today` pero `POST`/`GET /` → `403`; sin token → `401`.
  - Las pruebas usan fechas únicas lejanas (p. ej. años 2099) o limpian filas creadas para no interferir con el seed; limpiar auditorías y tasas creadas.
- [ ] **Step 2:** Ejecutar tests; esperar FAIL por módulos ausentes.
- [ ] **Step 3:** Implementar servicio (Decimal con `toDecimal`; `rateDate = dateOnlyToUtcDate(rateDate)`; upsert por `rateDate`; redondeo a 4 decimales con `toDecimal(...).toDecimalPlaces(4, ROUND_HALF_UP)`; validar > 0; auditoría transaccional) y rutas; montar en `app.ts`.
- [ ] **Step 4:** Ejecutar suite completa backend + typecheck + builds; esperar PASS.
- [ ] **Step 5:** Commit `feat: add exchange rate Soft-Guard service and endpoints`.

---

### Task 5: Verificación de cierre

- [ ] Ejecutar `npm.cmd --workspace backend test` con `TEST_DATABASE_URL` y PostgreSQL 16 activo; suite completa PASS.
- [ ] Ejecutar `npm.cmd --workspace backend run typecheck`, `npm.cmd --workspace backend run build`, `npm.cmd --workspace frontend run build`.
- [ ] Ejecutar `node scripts/check-safe-tracked.mjs`.
- [ ] Revisar diff del branch contra `main`; corregir y commitear si aparece algo.
- [ ] Mergear fast-forward a `main`, push a `origin/main`; opcionalmente redeploy Coolify si el usuario lo pide o al cerrar bloque.

## Out of Scope

- Frontend de contabilidad/tasas (se conecta en `T24`–`T34`).
- Cierre/reapertura manual de períodos y reportes contables (se implementan con reportes/admin posteriores).
- Matrices automáticas de asientos por módulo (se consumen desde `postJournalEntryInTransaction` en T10–T14).
