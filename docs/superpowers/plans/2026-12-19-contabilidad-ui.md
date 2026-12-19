# Contabilidad UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Add read endpoints and a real Contabilidad view for the Soft-Guard exchange rate, manual journal entries (create/detail/reverse) and chart of accounts.

**Architecture:** The existing `/api/v1/exchange-rates` and `/api/v1/journal-entries` write routes stay unchanged. Add `GET /api/v1/accounts` and `GET /api/v1/journal-entries` with branch scope and pagination, then replace the Contabilidad placeholder with `AccountingView` using tabs, modals and real API calls.

**Tech Stack:** Express 4, Prisma 6, PostgreSQL 16, Zod, React 19, Vite 8, TypeScript 5, Vitest/Supertest.

**Spec:** `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` §3.1, §6 and §8; `docs/spec/REQUERIMIENTOS_TECNICOS_COMPLETOS.md` §5.

## Global Constraints

- Functional currency `NIO`, `ROUND_HALF_UP`, two decimals; journal entries immutable and balanced.
- Closed periods reject movements; corrections happen through reversal entries.
- Roles `ADMIN` and `CONTADOR` only for accounting endpoints; branch scope enforced for non-ADMIN.
- Secrets never in frontend, logs or tests.

## Review Focus

- Stale responses when switching branch or paging quickly.
- Unbalanced or incomplete manual entries reaching the API.
- Reversing an already reversed entry.
- API error codes surfaced in Spanish.
- Rate stale warning and today date computed in `America/Managua`.

---

### Task 1: Accounting read endpoints

**Files:**
- Create: `backend/src/routes/account.routes.ts`
- Modify: `backend/src/routes/journal.routes.ts`, `backend/src/app.ts`
- Test: `backend/tests/db/accounting-read.test.ts`

- [x] Write failing tests for auth/RBAC, ordered accounts and scoped paginated journal list.
- [x] Implement `GET /api/v1/accounts` and `GET /api/v1/journal-entries`.
- [x] Run tests and typecheck.

### Task 2: Frontend API and Accounting view

**Files:**
- Modify: `frontend/src/api.ts`, `frontend/src/lib/format.ts`, `frontend/src/lib/format.test.ts`, `frontend/src/App.tsx`, `frontend/src/views/DashboardView.tsx`, `frontend/src/styles.css`
- Create: `frontend/src/views/AccountingView.tsx`

- [x] Add exchange-rate, account and journal API types/methods plus `nicaraguaTodayDateOnly` test.
- [x] Build rate tab, journal list/detail/reverse, manual entry modal and account catalog.
- [x] Wire navigation and quick action by role.

### Task 3: Verification and deployment

- [x] Run frontend tests/build, backend full suite, typecheck, backend build and `check-safe-tracked`.
- [ ] Fresh review, merge to `main`, push and redeploy Coolify lab.
