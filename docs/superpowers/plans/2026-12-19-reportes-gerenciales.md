# Reportes Gerenciales (T20) Implementation Plan

**Goal:** Exponer reportes contables y dashboards reales para ADMIN/CONTADOR y panel operativo de cajero.

**Architecture:** Servicio `reports.service.ts` agrega asientos `POSTED`/`REVERSED` con `decimal.js`; rutas `/api/v1/reports/*` con RBAC y alcance por sucursal; vista frontend `ReportsView.tsx`.

## Tasks

- [ ] **Task 1: Servicio y rutas de reportes**
  - `GET /api/v1/reports/trial-balance`
  - `GET /api/v1/reports/income-statement`
  - `GET /api/v1/reports/balance-sheet`
  - `GET /api/v1/reports/ar-aging`
  - `GET /api/v1/reports/ap-aging`
  - `GET /api/v1/reports/dashboard/cashier` (ADMIN/CAJERO)
  - `GET /api/v1/reports/dashboard/executive` (ADMIN/CONTADOR)
  - Tests de integración con datos contables reales y scoping.

- [ ] **Task 2: Frontend Reportes**
  - Tipos/métodos en `frontend/src/api.ts`.
  - `ReportsView.tsx` con pestañas Resumen, PyG, Balance, Balanza, CxC/CxP y Panel Cajero.
  - Navegación en `App.tsx` y estilos.

- [ ] **Task 3: Verificación y despliegue**
  - Suites, typecheck, builds, `check-safe-tracked`, revisión fresca, merge a `main`, push y redeploy Coolify.
