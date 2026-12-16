# Fundación Fase 1 (Paso 0 + T01–T05) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Construir la base reproducible del ERP: repositorio seguro, documentación canónica, monorepo `backend/` + `frontend/`, Docker/Caddy con límites de 4 GB, utilidad decimal exacta, esquema Prisma completo con restricciones SQL y seed inicial.

**Architecture:** Monorepo npm workspaces. El backend usa Node 22, TypeScript 5, Express 4, Prisma 6, Zod y Vitest; el frontend queda como cascarón Vite mínimo para T01 y se reemplaza después con el prototipo filtrado. PostgreSQL 16 corre en Docker; las pruebas unitarias no requieren Docker y las pruebas de triggers/seed usan una base PostgreSQL de prueba.

**Tech Stack:** Node 22, TypeScript 5.x, Express 4.21, Prisma 6.x, PostgreSQL 16, Zod, `decimal.js`, Vitest, Supertest, `pg`, Docker Compose, Caddy 2.8, React 19 + Vite 8 en frontend mínimo.

**Spec:** `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` (§3 reglas validadas, §4 infraestructura, §5 entorno, §7.2 auditoría, §8 arranque, §9 evaluación del prototipo) + `docs/spec/REQUERIMIENTOS_TECNICOS_COMPLETOS.md` (§5 catálogo contable, §6 esquema/triggers, §8 DevOps, §9 tareas) + `docs/spec/AUDITORIA_DOCUMENTAL.md` (AUD-001–AUD-034). Si hay conflicto entre documentos, gana el handoff; las secciones viejas del prototipo no se copian.

## Global Constraints

- Node 22 en Docker y CI; no usar sintaxis exclusiva de Node 24.
- TypeScript `5.x` en backend; no TypeScript 7 del prototipo.
- `POSTGRES_DB=paqueteria_erp`, usuario `erp_app`; PostgreSQL 16 Alpine con `mem_limit: 1024m`.
- `backend` con `mem_limit: 640m`, `NODE_OPTIONS=--max-old-space-size=448`, puerto interno `3000`.
- `frontend` con `mem_limit: 64m`; `caddy` con `mem_limit: 128m`; sin Puppeteer/Chromium.
- Variables de entorno según handoff §5; `PORT=3000`; secretos solo en `.env`; `.env.example` sin valores secretos.
- `APP_DOMAIN`, `CORS_ORIGIN` y `PUBLIC_TRACKING_BASE_URL` se derivan de dominio; `CARGOTRACK_ACCOUNT_CONFIRM_URL` es explícita.
- `.gitignore` excluye `/prototipo/`, `.env*` salvo `.env.example`, `node_modules/`, `dist/`, `coverage/`, uploads, logs y assets sensibles.
- No copiar a Git ni a `frontend/public`: `prototipo/public/assets/aistudio/`, `.aistudio/`, capturas con claves, PDFs/facturas de ejemplo.
- Español para mensajes de UI, nombres de commits pueden ser inglés corto; identificadores de código en inglés.
- `Tariff.isTaxable` es el único flag de IVA; prohibido `taxExempt` y `applyTax` en código nuevo.
- `ShipmentStatus` usa `EN_PAIS_DESTINO` (no `EN_ADUANA`) e incluye `ANULADO`; códigos CargoTrack: `1→REGISTRADO`, `4→EN_BODEGA_MIAMI`, `14→EN_TRANSITO`, `15→EN_PAIS_DESTINO`, `18→ENTREGADO`.
- Sin `tenantId`; sucursal vía `Branch`/`branchId` y `UserBranch`.
- `WarehouseReceipt` 1:N `Shipment`; `Shipment.warehouseReceipt` no es único.
- Contabilidad en `NIO`, `Decimal(14,2)`, redondeo `ROUND_HALF_UP`, tolerancia de ajuste cambiario `<= C$ 0.05`.
- Toda tarea cierra con tests verdes, `tsc --noEmit` y commit. No cerrar con pruebas saltadas salvo las de Docker/PostgreSQL cuando falte el servicio, y reportar el bloqueo explícitamente.
- En el host Windows actual `docker` no está instalado; `npm.cmd` funciona. Tasks 7–8 requieren PostgreSQL de prueba (`TEST_DATABASE_URL`) y Docker solo se usa para validar compose/imágenes.

## Review Focus

1. **Asientos inválidos en PostgreSQL:** un asiento con una línea, descuadrado, con período `CLOSED` o mutado después de `POSTED` debe fallar a nivel SQL al hacer `COMMIT`, no solo en aplicación. Lo cubre Task 7.
2. **Contrato de esquema:** `WarehouseReceipt` 1:N, `isTaxable` único, `EN_PAIS_DESTINO`/`ANULADO`, `dueDate` de crédito, banderas GPS y sucursal principal única. Lo cubren Tasks 5–6.
3. **Fuga de secretos:** ningún archivo de `prototipo/` ni captura/PDF con API key puede entrar a Git o al build del frontend. Lo cubre Task 1 con `git check-ignore` y una prueba de exclusión.
4. **Deriva de entorno/infraestructura:** `PORT` backend 3000, Caddy proxy a `backend:3000`, compose con todos los healthchecks y variables del handoff, `.env.example` sin secretos. Lo cubren Tasks 2–3.
5. **Redondeo y aritmética monetaria:** `1.45 lb × $6.50 = $9.43`, `10.005 → 10.01`, negativos con `ROUND_HALF_UP`; nunca `float` directo. Lo cubre Task 4.

---

### Task 1: Repositorio, `.gitignore` y línea base documental (Paso 0)

**Files:**
- Create: `.gitignore`
- Create: `.editorconfig`
- Create: `AGENTS.md`
- Create: `docs/spec/README.md`
- Copy: `ai_studio_code (6).txt` → `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md`
- Copy: `prototipo/REQUERIMIENTOS_TECNICOS_COMPLETOS.md` → `docs/spec/REQUERIMIENTOS_TECNICOS_COMPLETOS.md`
- Copy: `prototipo/AUDITORIA_DOCUMENTAL.md` → `docs/spec/AUDITORIA_DOCUMENTAL.md`
- Copy: `prototipo/MATRIZ_TRAZABILIDAD.md` → `docs/spec/MATRIZ_TRAZABILIDAD.md`
- Copy: `prototipo/PROPUESTA_PAQUETES_JINOTEGA.md` → `docs/spec/PROPUESTA_PAQUETES_JINOTEGA.md`
- Test: `scripts/check-safe-tracked.mjs`

**Interfaces:**
- Consumes: archivos fuente en la raíz y `prototipo/`; no se modifica `prototipo/`.
- Produces: repo Git en la raíz; jerarquía documental `docs/spec/`; script `node scripts/check-safe-tracked.mjs` que falla si hay rutas sensibles rastreadas.

- [ ] **Step 1: Inicializar Git en la raíz y crear `.gitignore`/`.editorconfig`**

`.gitignore` debe incluir al menos:

```gitignore
/prototipo/
node_modules/
dist/
coverage/
.env
.env.*
!.env.example
backend/uploads/
backend/prisma/*.db
*.log
.DS_Store
```

`.editorconfig`: UTF-8, LF, 2 espacios para TS/JSON/MD, 4 para Prisma/SQL.

- [ ] **Step 2: Copiar documentación y escribir jerarquía**

Copiar los cinco archivos listados a `docs/spec/` conservando contenido. Añadir al inicio de los cuatro documentos heredados una línea `> Documento base heredado. Ante conflicto, aplica HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md §3 y §7.` (sin borrar su contenido). `docs/spec/README.md` define la precedencia: handoff > requerimientos técnicos en detalles no contradictorios > auditoría como diagnóstico histórico; `prototipo/` es referencia local no versionada.

`AGENTS.md` raíz: secciones 1–2 reutilizables de `prototipo/AGENTS.md` (instalación de superpowers y flujo TDD/worktrees), más una sección 3 que apunte a `docs/spec/` y a las reglas del handoff. No copiar las reglas viejas `applyTax`, `EN_ADUANA` ni 80 mm fijo.

- [ ] **Step 3: Escribir prueba de seguridad de archivos rastreados y hacerla fallar**

`scripts/check-safe-tracked.mjs` ejecuta `git ls-files` y falla si alguna ruta coincide con `prototipo/`, `.aistudio/`, `API_KEY_`, `Factura-`, `.env` distinto de `.env.example`, o si `.gitignore` no ignora `prototipo/public/assets/aistudio/API_KEY_189707b3.jpg`. Ejecutar:

```powershell
node scripts/check-safe-tracked.mjs
```

Resultado esperado: FAIL porque el script aún no existe o porque hay rutas rastreadas no permitidas.

- [ ] **Step 4: Implementar el script y verificar**

El script debe devolver código 0 cuando no hay rutas prohibidas y mostrar la lista de infracciones cuando falla. Ejecutar:

```powershell
git check-ignore -v prototipo/public/assets/aistudio/API_KEY_189707b3.jpg
node scripts/check-safe-tracked.mjs
git status --short
```

Resultado esperado: `git check-ignore` muestra `.gitignore:1:/prototipo/`; script PASS; `git status` no lista `prototipo/` ni `ai_studio_code (6).txt`.

- [ ] **Step 5: Commit**

```powershell
git add .gitignore .editorconfig AGENTS.md docs/spec scripts/check-safe-tracked.mjs
git commit -m "chore: bootstrap repo and canonical spec baseline"
```

---

### Task 2: Monorepo npm workspaces, backend mínimo y health endpoint (T01)

**Files:**
- Create: `package.json`
- Create: `.nvmrc` (`22`)
- Create: `backend/package.json`
- Create: `backend/tsconfig.json`
- Create: `backend/vitest.config.ts`
- Create: `backend/src/config/env.ts`
- Create: `backend/src/app.ts`
- Create: `backend/src/server.ts`
- Create: `backend/tests/health.test.ts`
- Create: `frontend/package.json`
- Create: `frontend/vite.config.ts`
- Create: `frontend/index.html`
- Create: `frontend/src/main.tsx`
- Create: `frontend/tsconfig.json`

**Interfaces:**
- Consumes: Task 1.
- Produces: `createApp(): express.Express` en `backend/src/app.ts`; `parseEnv(raw: NodeJS.ProcessEnv): { NODE_ENV: 'development'|'test'|'production'; PORT: number }` en `backend/src/config/env.ts`; ruta `GET /api/v1/health` → HTTP 200 `{ "ok": true }`.

- [ ] **Step 1: Crear workspaces y dependencias**

Root `package.json` con `"private": true`, `"workspaces": ["backend", "frontend"]`, scripts `test:backend`, `typecheck:backend`, `build:backend`. Backend con Node >=22, TypeScript `~5.9`, Express `^4.21.2`, Zod, Prisma `6.x`, `@prisma/client` `6.x`, `decimal.js`; dev: `vitest`, `supertest`, `@types/express`, `@types/supertest`, `@types/node`, `tsx`, `@prisma/internals`, `pg`, `@types/pg`. Frontend mínimo con React 19, `@vitejs/plugin-react`, Vite 8, TypeScript 5.9, `vite.config.ts` y script `build`.

- [ ] **Step 2: Escribir test de health y hacerlo fallar**

`backend/tests/health.test.ts`:

```ts
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';

describe('GET /api/v1/health', () => {
  it('responde ok sin exponer configuración', async () => {
    const res = await request(createApp()).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });
});
```

Ejecutar `npm.cmd --workspace backend test -- health.test.ts`. Resultado esperado: FAIL porque `src/app.ts` no existe.

- [ ] **Step 3: Implementar `env.ts`, `app.ts` y `server.ts`**

`env.ts` valida con Zod `NODE_ENV` (default `development`) y `PORT` (coerce entero positivo, default `3000`). `app.ts` exporta `createApp()` y monta `GET /api/v1/health`. `server.ts` escucha en `0.0.0.0` usando `parseEnv(process.env)`. No exponer claves ni flags de proveedores en health.

- [ ] **Step 4: Verificar backend y frontend**

```powershell
npm.cmd install
npm.cmd --workspace backend test
npm.cmd --workspace backend run typecheck
npm.cmd --workspace frontend run build
```

Resultado esperado: test health PASS, typecheck 0 errores, build frontend OK.

- [ ] **Step 5: Commit**

```powershell
git add package.json package-lock.json .nvmrc backend frontend
git commit -m "feat: scaffold npm workspaces and backend health endpoint"
```

---

### Task 3: Docker Compose, Caddy, Dockerfiles y contrato de `.env.example` (T01)

**Files:**
- Create: `.env.example`
- Create: `backend/Dockerfile`
- Create: `frontend/Dockerfile`
- Create: `frontend/nginx.conf`
- Create: `Caddyfile`
- Create: `docker-compose.yml`
- Create: `backend/tests/env-example.test.ts`
- Create: `backend/tests/caddy-config.test.ts`

**Interfaces:**
- Consumes: Task 2 (`GET /api/v1/health`, backend puerto 3000, frontend build).
- Produces: servicios `postgres`, `backend`, `frontend`, `caddy`; `.env.example` con todas las variables del handoff §5; Caddy proxy `/api/*` → `backend:3000` y resto → `frontend:80`.

- [ ] **Step 1: Escribir pruebas estáticas de entorno y Caddy**

`env-example.test.ts` lee `.env.example` y exige las claves: `APP_DOMAIN`, `BRAND_NAME`, `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `DATABASE_URL`, `JWT_SECRET`, `BASE_CURRENCY`, `PORT`, `UPLOAD_DIR`, `UPLOAD_SIGNING_SECRET`, `RECEIPT_TOKEN_SECRET`, `WHATSAPP_ENABLED`, `META_GRAPH_VERSION`, `META_PHONE_NUMBER_ID`, `META_WABA_ID`, `META_ACCESS_TOKEN`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, `CARGOTRACK_BASE_URL`, `CARGOTRACK_API_KEY`, `CARGOTRACK_AGENT_ID`, `CARGOTRACK_ACCOUNT_CONFIRM_URL`, `CARGOTRACK_WEBHOOK_SECRET`, `CARGOTRACK_ALLOW_SCRAPE_FALLBACK`. Debe fallar si alguna clave tiene valor no vacío que parezca secreto (JWTs, `sk-`, claves largas) y exigir `CARGOTRACK_ALLOW_SCRAPE_FALLBACK=false`.

`caddy-config.test.ts` lee `Caddyfile` y exige `reverse_proxy backend:3000`, `reverse_proxy frontend:80`, `{$APP_DOMAIN}` y cabeceras de seguridad. Ejecutar ambos: FAIL porque archivos no existen.

- [ ] **Step 2: Crear `.env.example`, Dockerfiles, Caddyfile y compose**

`.env.example` con los nombres del handoff §5 y comentarios de derivación; sin secretos. Valores no secretos: `APP_DOMAIN=paquetes.shop`, `BRAND_NAME="Paquetes Jinotega"`, `POSTGRES_DB=paqueteria_erp`, `POSTGRES_USER=erp_app`, `BASE_CURRENCY=NIO`, `PORT=3000`, `UPLOAD_DIR=/app/uploads`, `META_GRAPH_VERSION=v21.0`, `CARGOTRACK_BASE_URL=https://gc.cargotrack.net/appl2.0/auto/api.asp`, `CARGOTRACK_ACCOUNT_CONFIRM_URL=https://paquetes.shop/api/v1/webhooks/cargotrack-account`, `CARGOTRACK_ALLOW_SCRAPE_FALLBACK=false`. Secretos vacíos.

`backend/Dockerfile`: `node:22-alpine`, multi-stage build TypeScript, usuario no root, `CMD ["node","dist/server.js"]`. `frontend/Dockerfile`: build con `node:22-alpine` y servir con `nginx:1.27-alpine` en puerto 80; el build final no incluye `prototipo/`. `frontend/nginx.conf` sirve `/healthz` con `200 "ok"` y hace fallback SPA a `/index.html`. `Caddyfile` con `www` redirect 301, headers HSTS/nosniff/frame/referrer, `request_body max_size 15MB`, `/api/*` a `backend:3000`, resto a `frontend:80`.

`docker-compose.yml`: imágenes/límites exactos, `depends_on` con `condition: service_healthy`, healthcheck en los cuatro servicios (`postgres`: `pg_isready`; `backend`: `node -e "fetch('http://localhost:3000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"`; `frontend`: `wget -qO- http://localhost/healthz`; `caddy`: `wget -qO- http://localhost`), `internal_net` interna para postgres y `edge_net`; backend solo en `edge_net` sin publicar puerto; Caddy publica `80:80` y `443:443`; volúmenes `pg_data`, `uploads_data`, `caddy_data`, `caddy_config`; `DATABASE_URL` con `connection_limit=15&pool_timeout=20`; `backend` recibe todas las variables del handoff §5.

- [ ] **Step 3: Ejecutar pruebas estáticas y validación Docker**

```powershell
npm.cmd --workspace backend test -- env-example.test.ts caddy-config.test.ts
docker compose config
```

Resultado esperado: pruebas PASS; `docker compose config` sin errores (requiere Docker instalado). Si Docker no está disponible, registrar el bloqueo y no marcar esta verificación como aprobada.

- [ ] **Step 4: Commit**

```powershell
git add .env.example backend/Dockerfile frontend/Dockerfile Caddyfile docker-compose.yml backend/tests/env-example.test.ts backend/tests/caddy-config.test.ts
git commit -m "build: add docker compose, caddy and env contract"
```

---

### Task 4: Utilidad decimal exacta (T05)

**Files:**
- Create: `backend/src/utils/decimal.ts`
- Test: `backend/tests/decimal.test.ts`

**Interfaces:**
- Produces: `toDecimal(value: Decimal.Value): Decimal`; `roundHalfUp(value: Decimal.Value, scale = 2): Decimal`; `mulRound(value: Decimal.Value, multiplier: Decimal.Value, scale = 2): Decimal`. Usa `decimal.js` con precisión 40 y `Decimal.ROUND_HALF_UP`.

- [ ] **Step 1: Escribir tests y hacerlos fallar**

`decimal.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { mulRound, roundHalfUp, toDecimal } from '../src/utils/decimal';

describe('decimal utils', () => {
  it('convierte strings y numeros sin float directo', () => {
    expect(toDecimal('0.1').plus('0.2').toString()).toBe('0.3');
  });
  it('redondea half-up a 2 decimales', () => {
    expect(roundHalfUp('10.005').toString()).toBe('10.01');
    expect(roundHalfUp('-10.005').toString()).toBe('-10.01');
  });
  it('calcula flete exacto 1.45 lb x 6.50 = 9.43', () => {
    expect(mulRound('1.45', '6.50').toFixed(2)).toBe('9.43');
  });
});
```

Ejecutar `npm.cmd --workspace backend test -- decimal.test.ts`: FAIL.

- [ ] **Step 2: Implementar `decimal.ts` y verificar**

Implementar las tres funciones con `decimal.js`; no usar `Number` para el resultado ni `Math.round`. Ejecutar:

```powershell
npm.cmd --workspace backend test -- decimal.test.ts
npm.cmd --workspace backend run typecheck
```

Resultado esperado: 3 tests PASS y typecheck limpio.

- [ ] **Step 3: Commit**

```powershell
git add backend/src/utils/decimal.ts backend/tests/decimal.test.ts
git commit -m "feat: add exact decimal arithmetic helpers"
```

---

### Task 5: Esquema Prisma — organización, catálogo, paquetería, bodega y entregas (T02 parte A)

**Files:**
- Create: `backend/prisma/schema.prisma`
- Create: `backend/tests/schema-core.test.ts`

**Interfaces:**
- Consumes: Task 2 (backend).
- Produces: `schema.prisma` con `generator client`, `datasource db` PostgreSQL y modelos/enums de esta parte; test `schema-core.test.ts` usa `getDMMF` de `@prisma/internals` para validar el contrato.

**Contrato mínimo (además de lo listado en requerimientos §6 y handoff §3):**
- Enums: `UserRole`, `ServiceModality`, `WeightUnit`, `ShipmentStatus` con `EN_PAIS_DESTINO` y `ANULADO` (sin `EN_ADUANA`), `ReconciliationStatus`, `DeliveryChannel`, `PaymentMode`, `TenderMethod`, `CashSessionStatus`, `DeliveryRunStatus`, `DeliveryStopOutcome`, `FieldCollectionMethod`, `DiscountScope`, `ShipmentIncidentType`, `IncidentStatus`, `AddressChangeStatus`.
- Modelos: `Branch` (`code` único, `latitude`/`longitude`, `active`, `isMain`), `User`, `UserBranch`, `AuditLog`, `SystemSetting`, `Customer` (fiscales `fiscalName`, `taxId`, `fiscalAddress`, `whatsappOptIn`, `whatsappOptInAt`, `whatsappOptOutAt`, `optInSource`, `creditLimitNio`, `creditEnabled`), `Tariff` (`isTaxable`, `ratePerLb`, `modality`, `minWeight` default 0, `roundUpWeight` default false), `DiscountRule` (`scope`, `targetId`, `percent`, `active`, `createdById`), `WarehouseReceipt` (`number` único, `pieces`, `grossWeight`), `Manifest`, `Shipment` (`warehouseReceiptId`, `declaredWeightLb`, `verifiedWeightLb`, `declaredValueUsd`, `deliveryAttemptCount`, `discountPercent`, `discountAmountNio`, `discountAmountUsd`, `version`, `reconciliationStatus` default `PENDING_VALIDATION`), `ShipmentEvent`, `ShipmentIncident`, `DeliveryZone` (`branchId`, `name`, `feeNio`, `active`), `DeliveryReceipt` (`receiptNumber` único, `publicToken` único, `channel`, `snapshot` Json, `pdfPath`, `replacedBy`), `DeliveryRun` (`branchId`, `collectionMethod`, `collectedTransferNio`, `transferReference`, `settledInCashSession`), `DeliveryStop` (`deliveryZoneId`, `deliveryFeeNio`, `collectionMethod`, `collectedTransferNio`, `transferReference`, `settledInCashSession`), `DeliveryAddressChange` (`audit fields`, `oldZoneId`, `newZoneId`, `differenceNio`, `changedById`, `reason`), `GeneralErrand`.
- Relaciones obligatorias: `WarehouseReceipt 1:N Shipment` (`Shipment.warehouseReceipt` no `@unique`); `Branch 1:N` en tablas operativas; `DeliveryReceipt` N:M con `Shipment` mediante tabla de unión o `DeliveryReceiptShipment`; `DiscountRule` con `Customer`/`Tariff` según `scope` (dos FK opcionales, una sola poblada, validación de servicio).

- [ ] **Step 1: Escribir `schema-core.test.ts` y hacerlo fallar**

El test lee `backend/prisma/schema.prisma` con `getDMMF({ datamodel })` y afirma:
1. `models` contiene los 19 modelos de esta tarea.
2. `WarehouseReceipt` tiene campo lista `shipments`; `Shipment.warehouseReceipt` no es único.
3. `ShipmentStatus` contiene `EN_PAIS_DESTINO`, `ANULADO`, `EN_BODEGA_JINOTEGA`, `ENTREGADO`; no contiene `EN_ADUANA`.
4. `Tariff` tiene `isTaxable`; el texto del schema no contiene `taxExempt` ni `applyTax`.
5. `Branch` tiene `latitude`, `longitude`, `isMain`; `DeliveryZone` y `DeliveryStop` tienen los campos de tarifa de entrega; `Shipment` tiene `deliveryAttemptCount`, `whatsappOptIn`, `whatsappOptOutAt`, `verifiedWeightLb`.
6. `UserBranch` existe y no existe `tenantId` en ningún modelo.

Ejecutar `npm.cmd --workspace backend test -- schema-core.test.ts`: FAIL.

- [ ] **Step 2: Implementar la parte A del schema**

Escribir el schema siguiendo requerimientos §6 con las correcciones del contrato y del handoff §3.1–§3.20. `generator client` con `provider = "prisma-client-js"`; `datasource db` PostgreSQL y `env("DATABASE_URL")`. Agregar `@@index` en `branchId`, `shipmentId`, `warehouseReceiptId`, `status` y `@@unique([branchId, code])` en `Branch`; el índice parcial de `isMain` va en SQL (Task 7).

- [ ] **Step 3: Generar, validar y correr test**

```powershell
npm.cmd --workspace backend exec prisma validate
npm.cmd --workspace backend exec prisma generate
npm.cmd --workspace backend test -- schema-core.test.ts
npm.cmd --workspace backend run typecheck
```

Resultado esperado: `prisma validate` OK, generate OK, test PASS.

- [ ] **Step 4: Commit**

```powershell
git add backend/prisma/schema.prisma backend/tests/schema-core.test.ts
git commit -m "feat: add core prisma schema for organization, shipments and delivery"
```

---

### Task 6: Esquema Prisma — contabilidad, caja/pagos, RRHH y notificaciones (T02 parte B)

**Files:**
- Modify: `backend/prisma/schema.prisma`
- Create: `backend/tests/schema-finance.test.ts`

**Interfaces:**
- Consumes: Task 5.
- Produces: modelos/enums de finanzas, RRHH y outbox; test `schema-finance.test.ts` con contrato DMMF.

**Contrato mínimo (además de requerimientos §6 y handoff §3):**
- Enums: `Currency`, `AccountType`, `EntryStatus`, `PeriodStatus`, `CashOverageStatus`, `EmployeeReceivableStatus`, `AttendanceType`, `LeaveType`, `LeaveStatus`, `ErrandType`, `ErrandStatus`, `NotificationStatus`.
- Modelos: `ExchangeRate`, `AccountingPeriod`, `Account`, `JournalEntry` (`reversesEntryId`/`reversedByEntryId` según relación de reversión, `branchId`), `JournalLine` (`debitBase`, `creditBase`, `currency`, `amountOriginal`, `exchangeRate`, `employeeId`), `CashRegisterSession`, `CashOverage` (`branchId`, `cashSessionId`, `amountNio`, `amountUsd`, `status`, `resolvedById`, `resolvedAt`, `resolutionReason`), `Payment` (`idempotencyKey` único, `receiptNumber` único, `branchId`, `cashSessionId` nullable, `exchangeRate`, `dueDate` nullable), `PaymentTender`, `PaymentAllocation`, `Supplier`, `Payable`, `BusinessExpense`, `EmployeeProfile`, `EmployeeReceivable`, `AttendanceRecord` (campos `distanceMeters`, `accuracyMeters`, `outOfGeofenceFlag`, `lowAccuracyFlag`, `clientRecordedAt`, `isOfflineSync`, `branchId`, `employeeId`), `LeaveRequest`, `PayrollConfig` (`inssSalaryCapNio`, `minWageNio`), `PayrollRun`, `PayrollItem` (`otherDeductionsNio`), `NotificationOutbox`.
- CxC: `CustomerLedgerEntry` o equivalente con `customerId`, `branchId`, `dueDate`, `balanceNio`, `status`, para bloqueo de crédito vencido; si se modela como `PaymentAllocation`/`Charge`, documentar la elección en un comentario del schema y en el test.
- `JournalEntry` debe permitir la transición `POSTED -> REVERSED` con `reversedByEntry` no nulo y mantener trazabilidad de `sourceModule`/`sourceId`.

- [ ] **Step 1: Escribir test de contrato y hacerlo fallar**

`backend/tests/schema-finance.test.ts` exige los modelos de esta tarea, `CashOverage.status`, `EmployeeReceivable`, `AttendanceRecord.lowAccuracyFlag`, `AttendanceRecord.outOfGeofenceFlag`, `PayrollConfig.inssSalaryCapNio`/`minWageNio`, `PayrollItem.otherDeductionsNio`, `Payment.idempotencyKey`, `Payment.cashSessionId` nullable, `CustomerLedgerEntry.dueDate` (o modelo sustituto documentado), y ausencia de `tenantId`.

Ejecutar: FAIL.

- [ ] **Step 2: Implementar la parte B y verificar**

Agregar relaciones inversas necesarias en modelos de Task 5; mantener `branchId` en asientos operativos y `UserBranch`. Ejecutar:

```powershell
npm.cmd --workspace backend exec prisma validate
npm.cmd --workspace backend exec prisma generate
npm.cmd --workspace backend test -- schema-core.test.ts schema-finance.test.ts
npm.cmd --workspace backend run typecheck
```

Resultado esperado: validate/generate OK, ambos tests PASS.

- [ ] **Step 3: Commit**

```powershell
git add backend/prisma/schema.prisma backend/tests/schema-finance.test.ts
git commit -m "feat: add finance, payroll and notification schema models"
```

---

### Task 7: Migración inicial y triggers SQL (T03)

**Files:**
- Create: `backend/prisma/migrations/20261216000000_init/migration.sql` (generada y ampliada)
- Create: `backend/prisma/migrations/migration_lock.toml` (generado por Prisma)
- Create: `backend/tests/db/helpers.ts`
- Create: `backend/tests/db/triggers.test.ts`
- Modify: `backend/package.json` (script `db:test:migrate`)

**Interfaces:**
- Consumes: Tasks 5–6; base PostgreSQL de prueba en `TEST_DATABASE_URL`.
- Produces: migración inicial con CHECKs, triggers diferidos de cuadre, inmutabilidad de `JournalEntry`/`JournalLine`, bloqueo de período `CLOSED`, índice único parcial de sucursal principal y triggers/constraints de integridad de entrega.

- [ ] **Step 1: Escribir pruebas de integración y hacerlas fallar**

`helpers.ts`: crea `Pool` desde `TEST_DATABASE_URL`; si falta la variable, lanza error de configuración (no saltar silenciosamente en el job de DB). `triggers.test.ts` cubre, dentro de transacciones revertidas:
1. `INSERT JournalEntry` + una sola línea: `COMMIT` falla con “al menos 2 líneas”.
2. Dos líneas descuadradas: `COMMIT` falla con “descuadrado”.
3. `DELETE FROM "JournalEntry"` falla.
4. `UPDATE "JournalEntry" SET description=...` sobre `POSTED` falla.
5. `UPDATE "JournalEntry" SET status='REVERSED', "reversedByEntry"='x'` sobre `POSTED` es aceptado si las demás columnas no cambian.
6. `DELETE FROM "JournalLine"` y su `UPDATE` fallan.
7. Insertar asiento en período `CLOSED` falla.
8. Dos `Branch` con `isMain=true` fallan por índice único parcial.
9. `WarehouseReceipt` con dos `Shipment` funciona; `Shipment.warehouseReceiptId` nullable/FK según schema.
10. `JournalLine` con débito y crédito ambos > 0 falla por CHECK.

Ejecutar contra Postgres de prueba: FAIL porque no existe migración/triggers.

- [ ] **Step 2: Generar migración inicial**

Con PostgreSQL de prueba disponible:

```powershell
npm.cmd --workspace backend exec prisma migrate dev --name init --create-only
```

Revisar que la migración incluya todas las tablas. No ejecutar `migrate dev` contra producción.

- [ ] **Step 3: Añadir SQL de integridad a la migración**

Añadir al final de `migration.sql`:
- CHECKs `chk_journal_line_non_negative`, `chk_journal_line_one_side`, importes no negativos en `Payment`/`CashRegisterSession` donde corresponda.
- Función/trigger diferido `fn_verify_journal_entry_balance` / `trg_verify_journal_entry_balance` (exacto de requerimientos §6.1).
- Función/trigger `fn_prevent_journal_entry_mutation` / `trg_immutable_journal_entry`: bloquea `DELETE`; permite solo `POSTED -> REVERSED` con `reversedByEntry IS NOT NULL` y sin cambiar `entryNumber`, `entryDate`, `periodCode`, `sourceModule`, `sourceId`, `description`, `createdById`, `createdAt` (corrección AUD-008).
- Función/trigger `fn_prevent_journal_line_mutation` / `trg_no_mutate_journal_line`: bloquea `UPDATE` y `DELETE` de líneas.
- Trigger `fn_prevent_journal_in_closed_period` / `trg_journal_entry_closed_period`: bloquea `INSERT`/`UPDATE` de `JournalEntry` si `AccountingPeriod.status='CLOSED'` para `periodCode` (AUD-008).
- Índice único parcial: `CREATE UNIQUE INDEX "uq_branch_single_main" ON "Branch" ("isMain") WHERE "isMain" = true;`.
- CHECK de que `DeliveryReceipt.receiptNumber` empiece por `REC-` no es obligatorio si el formato se valida en servicio; documentar decisión en el comentario de migración.

- [ ] **Step 4: Aplicar y correr pruebas de triggers**

```powershell
$env:DATABASE_URL = $env:TEST_DATABASE_URL
npm.cmd --workspace backend exec prisma migrate deploy
npm.cmd --workspace backend test -- db/triggers.test.ts
```

Resultado esperado: migración aplicada y 10 pruebas PASS. Si no hay PostgreSQL/Docker local, dejar este paso como BLOQUEADO y no hacer commit de una migración no verificada sin avisar.

- [ ] **Step 5: Commit**

```powershell
git add backend/prisma/migrations backend/tests/db backend/package.json
git commit -m "feat: add initial migration with accounting and branch invariants"
```

---

### Task 8: Seed inicial idempotente (T04)

**Files:**
- Create: `backend/prisma/seed.ts`
- Create: `backend/tests/db/seed.test.ts`
- Modify: `backend/package.json` (script `prisma.seed` y `db:seed`)
- Create: `.env.test.example` (variables de DB de prueba y coordenadas de fixture, sin secretos reales)

**Interfaces:**
- Consumes: Tasks 5–7; `TEST_DATABASE_URL`; `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`, `JINOTEGA_LAT`, `JINOTEGA_LNG` para ejecución real.
- Produces: catálogo NIIF PYMES, sucursal `JINOTEGA` principal con coordenadas de entorno, tasa BCN `36.6243`, tarifas `AIR` `$6.50/lb` y `MAR` `$2.50/lb` con `isTaxable=false`, `PayrollConfig` inicial, `SystemSetting.autoLockerEnabled=false` y usuarios de prueba solo fuera de producción.

- [ ] **Step 1: Escribir prueba de seed y hacerla fallar**

`seed.test.ts` (con `TEST_DATABASE_URL` y migración aplicada) ejecuta el seed dos veces y afirma:
- `Branch` con `code='JINOTEGA'`, `isMain=true`, coordenadas no nulas.
- Existe `ExchangeRate` con `rate=36.6243` y fecha idempotente.
- `Tariff` `AIR`/`MAR` con tasas `6.50`/`2.50`, `isTaxable=false`, `minWeight=0`, `roundUpWeight=false`.
- `SystemSetting.autoLockerEnabled=false`; existe `PayrollConfig` con `inssSalaryCapNio` y `minWageNio` no nulos.
- Cuentas NIIF base existen (al menos `1101.01`, `1101.02`, `1102.01`, `1103.01`, `1103.02`, `2102.01`, `2103.02`, `4101.04`, `4202.01`, `5301.02`).
- Segunda ejecución no duplica filas (conteos iguales).

Ejecutar: FAIL.

- [ ] **Step 2: Implementar seed**

Leer variables con Zod; falla con mensaje claro si faltan `JINOTEGA_LAT`, `JINOTEGA_LNG` o credenciales admin cuando `NODE_ENV=production`. En producción crear solo admin; en `test`/`development` crear usuarios de prueba por rol con `UserBranch` a Jinotega. Usar `upsert` por claves naturales y `bcrypt`/`bcryptjs` para hash de contraseña (añadir dependencia si no está). No imprimir secretos.

- [ ] **Step 3: Ejecutar seed y verificar**

```powershell
$env:DATABASE_URL = $env:TEST_DATABASE_URL
npm.cmd --workspace backend exec prisma db seed
npm.cmd --workspace backend test -- db/seed.test.ts
```

Resultado esperado: seed corre dos veces sin duplicados; pruebas PASS.

- [ ] **Step 4: Commit**

```powershell
git add backend/prisma/seed.ts backend/tests/db/seed.test.ts backend/package.json
git commit -m "feat: add idempotent seed for Jinotega branch, accounts and tariffs"
```

---

## Prerrequisitos abiertos para ejecución

- Las coordenadas reales de la sucursal Jinotega no están en la especificación. Tasks 7–8 usan coordenadas de fixture en `.env.test.example`; el seed de producción exige `JINOTEGA_LAT`/`JINOTEGA_LNG` reales. No inventar coordenadas para producción.
- Tasks 7–8 requieren una instancia PostgreSQL 16 accesible (`TEST_DATABASE_URL`). Sin Docker/Postgres local, las pruebas unitarias de Tasks 1–6 pueden correr, pero triggers y seed quedan bloqueados.
- `CARGOTRACK_API_KEY` se mantiene solo en `.env` al iniciar programación y se rota antes de producción; nunca se pega en docs, tests o plan.

## Fuera de este plan (siguientes planes)

- `T06`–`T23`: auth/RBAC, contabilidad, cotizador, shipments, CargoTrack/CSV, caja, pagos, gastos, motomandados, mandados, MITRAB, asistencia GPS, reportes, WhatsApp, rastreo público.
- `T24`–`T34`: migración filtrada del frontend del prototipo, impresión/PDF, web pública, hardening VPS, despliegue y backups.
- La integración real DGI y los submayores de Fase 2 quedan fuera de Fase 1.
