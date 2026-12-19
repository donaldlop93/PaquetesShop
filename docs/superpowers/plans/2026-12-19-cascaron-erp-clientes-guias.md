# Cascarón ERP, Clientes y Guías — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reemplazar la pantalla provisional posterior al login por un cascarón ERP usable con Inicio, Clientes y Guías conectados a las APIs reales existentes.

**Architecture:** SPA React 19 + Vite sin framework de rutas externo. El estado de sesión vive en memoria en `App.tsx`; cada vista consume el cliente tipado de `frontend/src/api.ts` con JWT Bearer. Se agrega un endpoint autenticado de solo lectura `GET /api/v1/tariffs` para poblar el cotizador. Los estilos son CSS propio con la marca navy/naranja existente.

**Tech Stack:** React 19, TypeScript 5.9, Vite 8, Vitest para lógica de frontend, Express 4 + Prisma + PostgreSQL para el endpoint de tarifas.

**Spec:** `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` §3.1, §3.12, §3.13, §3.20 y reglas de `AGENTS.md`.

## Global Constraints

- Único flag de IVA: `Tariff.isTaxable`; prohibido mostrar o enviar `taxExempt`/`applyTax`.
- Peso exacto en libras, sin redondeo ni peso volumétrico.
- `DiscountRule` y crédito se reflejan desde el backend; el frontend nunca calcula totales oficiales.
- El frontend no inventa URLs ni tasas: toda cifra viene de la API.
- Crédito editable solo por `ADMIN`; el backend sigue siendo la autoridad.
- No incluir secretos, claves ni assets sensibles del prototipo.

## Review Focus

- Sesión sin token o token vencido: la UI debe volver al login ante 401.
- Usuario no `ADMIN`: no debe poder enviar campos de crédito ni ver controles de edición de crédito.
- Crear guía repetida por doble clic: la misma `idempotencyKey` evita duplicados.
- Cotización con tarifa inactiva o tasa faltante: mostrar error legible sin crear guía.
- Anulación de guía pagada o entregada: mostrar el error del backend sin simular éxito.

---

### Task 1: Endpoint de tarifas activas

**Files:**
- Create: `backend/src/routes/tariff.routes.ts`
- Modify: `backend/src/app.ts`
- Test: `backend/tests/db/tariff-routes.test.ts`

**Interfaces:**
- Produces: `GET /api/v1/tariffs` autenticado → `{ tariffs: Array<{ id, code, name, modality, currency, ratePerLb, taxRate, specialArticleFee, isTaxable, isActive }> }`.

- [ ] **Step 1: Write failing integration test** verifying 401 without token, 200 with ADMIN, active tariffs sorted by code and `isTaxable` boolean.
- [ ] **Step 2: Implement route** reading active tariffs and mounting it in `createApp()`.
- [ ] **Step 3: Run test and typecheck.**

### Task 2: Cliente API tipado y utilidades de presentación

**Files:**
- Modify: `frontend/src/api.ts`
- Create: `frontend/src/lib/format.ts`
- Create: `frontend/src/lib/format.test.ts`
- Modify: `frontend/package.json`, `package-lock.json`

**Interfaces:**
- Produces: `api` methods with token: `listCustomers`, `createCustomer`, `updateCustomer`, `listTariffs`, `quoteShipment`, `createShipment`, `listShipments`, `getShipment`, `cancelShipment`, `importCargotrackCsv`.
- Produces: label maps and `formatMoney`, `formatDate`, `statusTone`, `canManageCustomers`, `canCancelShipments`.

- [ ] **Step 1: Write failing unit tests** for currency/date formatting and role/status helpers.
- [ ] **Step 2: Implement API client and helpers**, including 401 callback and Spanish error translation.
- [ ] **Step 3: Run frontend tests and typecheck.**

### Task 3: Cascarón ERP, Inicio, Clientes y Guías

**Files:**
- Replace: `frontend/src/App.tsx`, `frontend/src/pages.tsx`, `frontend/src/styles.css`
- Create: `frontend/src/components/Icon.tsx`
- Create: `frontend/src/components/Modal.tsx`
- Create: `frontend/src/views/DashboardView.tsx`
- Create: `frontend/src/views/CustomersView.tsx`
- Create: `frontend/src/views/ShipmentsView.tsx`
- Create: `frontend/src/views/ComingSoonView.tsx`

- [ ] **Step 1: Build authenticated shell** with sidebar, mobile navigation, branch selector, role badge, logout and 401 handling.
- [ ] **Step 2: Build Dashboard** with real shipment/customer counts and quick actions.
- [ ] **Step 3: Build Customers** search, create/edit modal, opt-in WhatsApp, admin-only credit fields.
- [ ] **Step 4: Build Shipments** list with filters, quote/create modal using real tariffs and discounts, detail modal with timeline, cancel action, CSV import modal with dry-run preview.
- [ ] **Step 5: Run frontend tests, frontend build and backend regression suite.**

### Task 4: Verificación y despliegue

- [ ] **Step 1: Run backend suite, typecheck, backend/frontend builds, frontend tests and safe-tracked check.**
- [ ] **Step 2: Review the diff, fix findings, merge to `main`, push and redeploy Coolify lab.**
- [ ] **Step 3: Verify public health and new authenticated routes return 401 without token; confirm new frontend asset is served.**
