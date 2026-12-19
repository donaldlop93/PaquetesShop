# T13 Caja y Arqueo Ciego + T14 Pagos Mixtos Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans task-by-task. Steps use `- [ ]`.

**Goal:** Implement cash sessions with true blind close and overage liabilities, plus idempotent mixed payments with partial credit, atomic CxC control and accounting entries.

**Architecture:** Two backend modules: `cash-session.service.ts` + `cashSession.routes.ts`, and `payment.service.ts` + `payment.routes.ts`. Both use Prisma transactions, existing `postJournalEntryInTransaction`, `resolveExchangeRate`, `assertBranchAccess`, Zod and audit service.

**Tech Stack:** Node 22, TypeScript 5, Express 4, Prisma 6, PostgreSQL 16, Zod, Vitest + Supertest.

**Spec:** `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` §3.3, §3.5; `docs/spec/REQUERIMIENTOS_TECNICOS_COMPLETOS.md` §4.2, §5.1, §7.

## Global Constraints

- Functional currency NIO, `ROUND_HALF_UP`, `Decimal(14,2)`.
- Blind close: cashier never receives expected balances before closing.
- Shortage: `EmployeeReceivable` (`1103.02`) + journal entry; overage: `CashOverage` `PENDING_REVIEW`, no income and no netting.
- Payments idempotent by `idempotencyKey`; mixed tenders with change; `cashSessionId` nullable for transfer/card-only payments.
- Credit only if `creditEnabled`, within `creditLimitNio - saldoActualCxC`; overdue balance blocks credit unless `ADMIN` with audited reason; payment to CxC applies to oldest overdue first; due date is 30 calendar days after payment/delivery event.
- Roles: `ADMIN`, `CAJERO` for cash and payments; branch scope enforced with `assertBranchAccess`.

## Review Focus

- Concurrent close/payment on the same session or credit limit (row/advisory locks).
- Idempotent replay with different payload must conflict, not duplicate.
- USD shortages converted at the day's rate and recorded in NIO.
- Credit exception only `ADMIN` and audited.
- Tendering change never creates negative drawer balances and only cash tenders require a cash session.

---

### Task 1: Cash sessions and blind close

**Files:**
- Create: `backend/tests/db/cash-session-routes.test.ts`
- Create: `backend/src/services/cash-session.service.ts`
- Create: `backend/src/routes/cashSession.routes.ts`
- Modify: `backend/src/app.ts`

**Interfaces:**
- Produces: `POST /api/v1/cash-sessions/open`, `GET /api/v1/cash-sessions/current`, `POST /api/v1/cash-sessions/:id/close`.
- Status codes: 201 open; 200 current/close; 403 branch/RBAC; 409 `OPEN_CASH_SESSION_EXISTS`; 422 `CASHIER_EMPLOYEE_PROFILE_REQUIRED`; 404 `CASH_SESSION_NOT_FOUND`; 409 `CASH_SESSION_CLOSED`.

- [ ] **Step 1:** Write failing integration tests: open/current redacts expected; duplicate open; RBAC/branch; close with NIO/USD sales and change creating `EmployeeReceivable` + journal entry; overage creates `CashOverage` without journal/income; no netting between currencies; missing employee profile rejects without mutation.
- [ ] **Step 2:** Run tests and confirm RED.
- [ ] **Step 3:** Implement service/routes and mount in app.
- [ ] **Step 4:** Run tests GREEN, typecheck, commit.

### Task 2: Mixed payments and credit control

**Files:**
- Create: `backend/tests/db/payment-routes.test.ts`
- Create: `backend/src/services/payment.service.ts`
- Create: `backend/src/routes/payment.routes.ts`
- Modify: `backend/src/app.ts`

**Interfaces:**
- Produces: `POST /api/v1/payments`, `GET /api/v1/payments/:id`.
- Body: `{ idempotencyKey, branchId?, cashSessionId?, customerId, allocations:[{ shipmentId, amountBaseNio }], tenders:[{ method, currency, amountOrig, referenceCode? }], useCredit?, creditExceptionReason? }`.
- Errors: 400 `VALIDATION_ERROR`; 403; 404 customer/shipment/session; 409 `IDEMPOTENCY_CONFLICT`; 422 `SHIPMENT_ALREADY_CANCELLED`, `ALLOCATION_EXCEEDS_BALANCE`, `MIXED_CUSTOMER_BATCH`, `SHIPMENT_BRANCH_MISMATCH`, `INSUFFICIENT_TENDER`, `CREDIT_NOT_ENABLED`, `CREDIT_LIMIT_EXCEEDED`, `OVERDUE_CREDIT_BLOCKED`, `CREDIT_EXCEPTION_FORBIDDEN`, `INVALID_TENDER`, `UNDERPAYMENT_FX`.

- [ ] **Step 1:** Write failing integration tests for mixed payment with change, accounting lines, replay/conflict; transfer-only without session; partial credit with limit/overdue/ADMIN exception/dueDate; allocation/tender validation.
- [ ] **Step 2:** Run tests and confirm RED.
- [ ] **Step 3:** Implement service/routes and mount in app.
- [ ] **Step 4:** Run tests GREEN, typecheck, commit.

### Task 3: Full verification, review and deployment

- [ ] **Step 1:** Run full backend suite with `TEST_DATABASE_URL`, typecheck, builds, `check-safe-tracked`.
- [ ] **Step 2:** Fresh review, fix Critical/Important findings.
- [ ] **Step 3:** Merge to `main`, push `origin/main`, redeploy Coolify and verify public health and auth-protected new routes.
