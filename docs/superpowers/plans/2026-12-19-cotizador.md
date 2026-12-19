# T10 Cotizador de Paquetes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cotizar fletes por peso real exacto con tarifa congelada, descuentos por cliente/tarifa, IVA opcional por `Tariff.isTaxable`, artículo especial y tasa Soft-Guard, expuesto en `POST /api/v1/shipments/quote`.

**Architecture:** Funciones puras de cálculo decimal en `pricing-core.ts`, resolución de tarifa/descuento/tasa en `pricing.service.ts`, y ruta autenticada en `shipment.routes.ts`. Sin redondeos de peso ni mínimos.

**Tech Stack:** Express 4, Prisma 6, Zod, decimal.js, Vitest, Supertest.

**Spec:** `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` §3.1, §3.12; `docs/superpowers/plans/2026-12-18-contabilidad-tasas.md`.

## Global Constraints

- Peso exacto (`minWeight = 0`, `roundUpWeight = false`), sin peso volumétrico.
- `Tariff.isTaxable` es el único control de IVA (default `false`); prohibido `taxExempt`/`applyTax`.
- Descuento `DiscountRule` solo porcentaje fijo, precedencia cliente sobre tarifa, sin acumular, sobre flete antes de IVA, con snapshot.
- Tasa Soft-Guard `<= fecha` con `rateStaleAlert`; nunca bloquear por tasa atrasada.
- Montos `Decimal(14,2)` `ROUND_HALF_UP`; moneda funcional `NIO`.

## Review Focus

- Peso con 4 decimales y multiplicación por tarifa (p. ej. `1.45 * 6.50 = 9.43`), sin redondeo a entero ni mínimo.
- Descuento cliente prevalece sobre tarifa y no se suman; base de IVA es flete neto más recargo especial.
- Tarifa con `isTaxable=false` nunca cobra IVA aunque el cliente lo pida; no existe `applyTax` en el contrato.
- Tasa atrasada devuelve `rateStaleAlert=true` y cotiza igual.
- Roles no autorizados (`CONTADOR`, `REPARTIDOR`) reciben `403`.

---

### Task 1: Núcleo puro de cotización

**Files:**
- Create: `backend/src/services/pricing-core.ts`
- Test: `backend/tests/pricing-core.test.ts`

**Interfaces:**
- Produces: `calculatePricing(input: PricingInput): PricingResult`, `PricingInput`, `PricingResult`.

- [ ] **Step 1:** Test decimal: `1.45 lb * 6.50 = 9.43`, `isTaxable=false` sin IVA, `isTaxable=true` IVA 15% sobre flete neto + recargo, descuento porcentual sobre flete (no recargo), totales NIO/USD, peso inválido.
- [ ] **Step 2:** Ejecutar test y verificar fallo por módulo ausente.
- [ ] **Step 3:** Implementar `calculatePricing` con `decimal.js` y `mulRound`/`roundHalfUp`.
- [ ] **Step 4:** Ejecutar test PASS.
- [ ] **Step 5:** Commit `feat: add exact package pricing calculator`.

### Task 2: Servicio de cotización con tarifa, descuentos y Soft-Guard

**Files:**
- Create: `backend/src/services/pricing.service.ts`
- Test: `backend/tests/db/pricing-service.test.ts`

**Interfaces:**
- Consumes: `calculatePricing`, `resolveExchangeRate`.
- Produces: `quoteShipment(prisma, input): Promise<ShipmentQuote>`; input `{ tariffId, weightLb, customerId?, isSpecialArticle? }`; `quoteShipmentSchema` en ruta.

- [ ] **Step 1:** Tests DB: tarifa activa AIR/MAR, tarifa inactiva `422 TARIFF_INACTIVE`, cliente inexistente `404 CUSTOMER_NOT_FOUND`, descuento cliente prevalece sobre tarifa, descuento tarifa si no hay cliente, tasa Soft-Guard `rateStaleAlert`.
- [ ] **Step 2:** RED.
- [ ] **Step 3:** Implementar búsqueda de tarifa, reglas activas `CUSTOMER`/`TARIFF` (más reciente si duplicadas), tasa con `resolveExchangeRate`, snapshot y serialización decimal.
- [ ] **Step 4:** Suite de archivo PASS y typecheck.
- [ ] **Step 5:** Commit `feat: add shipment quote service with discounts and soft-guard`.

### Task 3: Ruta `POST /api/v1/shipments/quote`

**Files:**
- Create: `backend/src/routes/shipment.routes.ts`
- Modify: `backend/src/app.ts`
- Test: `backend/tests/db/pricing-routes.test.ts`

**Interfaces:**
- Produces: `createShipmentRouter(deps): Router` montado en `/api/v1/shipments`.

- [ ] **Step 1:** Tests HTTP: 401 sin token, 403 `CONTADOR`/`REPARTIDOR`, 400 peso inválido/faltante, 200 `ADMIN`/`CAJERO`/`OPERADOR_BODEGA` con `quote`, 422 tarifa inactiva.
- [ ] **Step 2:** RED.
- [ ] **Step 3:** Implementar Zod + `requireAuth` + `requireRole('ADMIN','CAJERO','OPERADOR_BODEGA')` + `quoteShipment`.
- [ ] **Step 4:** Suite completa backend, typecheck, builds y `check-safe-tracked`.
- [ ] **Step 5:** Commit `feat: add shipment quote endpoint`.

## Verification

- `npm.cmd --workspace backend test` con `TEST_DATABASE_URL`.
- `npm.cmd --workspace backend run typecheck`
- `npm.cmd --workspace backend run build`
- `npm.cmd --workspace frontend run build`
- `node scripts/check-safe-tracked.mjs`
