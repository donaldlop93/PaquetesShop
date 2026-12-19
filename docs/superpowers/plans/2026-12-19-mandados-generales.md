# Mandados Generales (GeneralErrand) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the GeneralErrand module with endpoints, accounting separation (`2103.02` / `1103.02` / `4101.04`), branch/RBAC checks, and a UI for creating and completing errands.

**Architecture:** New `errand.service.ts` handles transactional creation/completion and journal postings through `postJournalEntryInTransaction`. New `errand.routes.ts` mounts under `/api/v1/errands`. Frontend adds a Mandados tab to `DeliveriesView` with create/complete modals.

**Tech Stack:** Express 4, Prisma 6, PostgreSQL 16, Zod, React 19, Vitest.

**Spec:** `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` §3.7 and `docs/spec/REQUERIMIENTOS_TECNICOS_COMPLETOS.md` §4.3.3, §5.1, §7.1–7.2.

## Global Constraints

- `purchaseAdvanceNio` is third-party custody (`2103.02`) and never revenue.
- `serviceFeeNio` is revenue (`4101.04`); internal company errands must have fee `0`.
- Advance creation entry: Debit `1103.02` (employee) / Credit `2103.02`.
- Completion entry: settle advance Debit `2103.02` / Credit `1103.02`; collect fee Debit `1101.01` / Credit `4101.04`.
- Roles: create `ADMIN`/`CAJERO`; complete `ADMIN`/`CAJERO`/`REPARTIDOR` (own errands only); list branch-scoped, `REPARTIDOR` own only.
- All accounting uses `postJournalEntryInTransaction`; errand numbering uses advisory lock.

---

### Task 1: Backend errand service, routes and tests

**Files:**
- Create: `backend/src/services/errand.service.ts`
- Create: `backend/src/routes/errand.routes.ts`
- Modify: `backend/src/app.ts`
- Test: `backend/tests/db/errand-routes.test.ts`

**Interfaces:**
- `createErrand(prisma, input, actor)` returns serialized errand with `advanceJournalEntryId`.
- `listErrands(prisma, filters)` returns branch/role-scoped errands.
- `completeErrand(prisma, id, input, actor)` returns `{ errand, replayed }`.
- Routes: `POST /api/v1/errands`, `GET /api/v1/errands`, `PATCH /api/v1/errands/:id/complete`.

- [ ] Write failing integration tests for: create with advance posting `1103.02`/`2103.02` and no `4101.04`; completion with fee + advance posting `2103.02`/`1103.02` and `1101.01`/`4101.04`; internal fee rejection; RBAC/branch/repartidor ownership; replay/idempotent completion; validation.
- [ ] Run test and confirm RED.
- [ ] Implement service and routes; mount router.
- [ ] Run test until GREEN, typecheck.

### Task 2: Frontend API and UI

**Files:**
- Modify: `frontend/src/api.ts`
- Modify: `frontend/src/lib/format.ts`
- Modify: `frontend/src/lib/format.test.ts`
- Modify: `frontend/src/views/DeliveriesView.tsx`
- Modify: `frontend/src/App.tsx` (remove `Pronto` badge from deliveries)

- [ ] Add errand types/methods and format labels/tests.
- [ ] Add Mandados tab, create modal and complete modal with GPS.
- [ ] Verify frontend tests/build.

### Task 3: Verification, review, merge and deploy

- [ ] Run full backend suite with `TEST_DATABASE_URL`, backend typecheck/build, frontend tests/build, `check-safe-tracked`.
- [ ] Fresh review; fix Critical/Important with TDD.
- [ ] Fast-forward merge to `main`, push `origin/main`, redeploy Coolify and verify public health/new route 401.
