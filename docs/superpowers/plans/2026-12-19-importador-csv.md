# T12B Importador CSV de Bodega — Plan de Implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:test-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Implementar `POST /api/v1/shipments/import-cargotrack` para validar e importar manifiestos CSV de bodega con conciliación `WR`, peso verificado y alta en lote.

**Architecture:** Parser CSV puro en `backend/src/utils/csv-manifest.ts`; servicio de importación en `backend/src/services/cargotrack-import.service.ts`; router en `backend/src/routes/cargotrackImport.routes.ts` montado bajo `/api/v1/shipments`. Reutiliza `upsertCustomer`, `createShipment`, `calculatePricing` y `writeAuditLog`.

**Tech Stack:** Express 4, Prisma 6, PostgreSQL 16, Zod, decimal.js, Vitest/Supertest.

**Spec:** `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` §2.2, §3.7 (`T12B`), §3.16, §3.19; `docs/spec/REQUERIMIENTOS_TECNICOS_COMPLETOS.md` §4.1.

## Global Constraints

- Peso real exacto en libras, 4 decimales, máximo 5000 lb. Sin peso volumétrico.
- IVA solo `Tariff.isTaxable`; prohibido `applyTax`/`taxExempt`. Tarifa y descuentos congelados en la guía al recalcular.
- `WarehouseReceipt` 1:N `Shipment`; conciliar por `package_number`/`label_number`/`tracking` repartiendo por `WR`.
- Máximo 2000 filas. Importación idempotente: reimportar el mismo CSV no duplica guías ni eventos.
- Si la guía está `ENTREGADO` o `ANULADO` no se recalcula: se registra incidente `OTHER` para `ADMIN`.
- Roles: `ADMIN`, `CAJERO`, `OPERADOR_BODEGA`; alcance por sucursal con `assertBranchAccess`.
- Respuesta JSON en español para `statusReason`; códigos de error estables en inglés.

## Review Focus

- CSV con comillas, comas, saltos de línea y BOM; delimitador `,` o `;`; columnas extra/missing.
- Dos guías con el mismo `WR`: una fila solo con `WR` es ambigua; una fila con tracking la resuelve.
- Reimportación: sin duplicar guías, manifest, WR, eventos ni incidentes.
- Recalcular con pago previo: `paidBaseNio` se conserva; exceso queda como saldo a favor visible en respuesta.
- Caracteres Unicode en nombres y descripciones; no romper con acentos.

---

### Task 1: Parser CSV puro

**Files:** Create `backend/src/utils/csv-manifest.ts`, `backend/tests/csv-manifest.test.ts`.

- [ ] Test: parsea BOM, comillas escapadas, comas y `\n` dentro de comillas, delimitador `;`, aliases de encabezados (`guia_pj`, `wr`, `tracking_tienda`, `awb`, `cliente`, `whatsapp`, `modalidad`, `peso_lb`, `descripcion`, `modo_pago`, `package_number`, `label_number`). Rechaza vacío, encabezados faltantes y más de 2000 filas con códigos `CSV_INVALID`/`CSV_TOO_MANY_ROWS`.
- [ ] Implementar `parseManifestCsv(text): { headers: string[]; rows: Array<{ rowNumber: number; values: Record<string, string>; rawCellCount: number }> }` y `ManifestCsvError`.
- [ ] Verificar test + typecheck; commit.

### Task 2: Servicio de importación y ruta

**Files:** Create `backend/src/services/cargotrack-import.service.ts`, `backend/src/routes/cargotrackImport.routes.ts`, `backend/tests/db/cargotrack-import.test.ts`; Modify `backend/src/app.ts`.

- [ ] Test integración RED: auth/rol 403, branch scope 403, CSV inválido 400, >2000 filas 422.
- [ ] Test dry-run: clasifica `NUEVA_GUIA`, `CONCILIAR_INGRESO`, `DISCREPANCIA_PESO`, `ERROR` sin escribir.
- [ ] Test commit altas: crea cliente por WhatsApp, `WarehouseReceipt` compartido con piezas/peso agregados, `Manifest` por AWB, guía `REGISTRADO` con snapshots; reimportar no duplica.
- [ ] Test conciliación: guía `PENDING_VALIDATION` + WR/AWB pasa a `RESOLVED`; `WR` ambiguo con múltiples guías da `ERROR`; `WR` distinto da error.
- [ ] Test discrepancia: recalcula flete/IVA/descuento con tarifa congelada, guarda `verifiedWeightLb`, diferencia, usuario, fecha, auditoría y evento; conserva `paidBaseNio`; reimportar no repite evento. Guía `ENTREGADO`/`ANULADO` no recalcula y crea incidente único.
- [ ] Implementar `importCargotrackCsv(prisma, input, actor)` y `POST /api/v1/shipments/import-cargotrack` con Zod `{ csv, branchId?, dryRun? }`.
- [ ] Verificar suite DB, typecheck/build; commit.

### Task 3: Verificación final y despliegue

- [ ] Suite completa backend con `TEST_DATABASE_URL`, typecheck, builds backend/frontend, `node scripts/check-safe-tracked.mjs`.
- [ ] Revisión fresca del diff, corregir Critical/Important.
- [ ] Merge fast-forward a `main`, push `origin/main`, redeploy Coolify y verificar público: health 200; `POST /api/v1/shipments/import-cargotrack` sin token 401.
