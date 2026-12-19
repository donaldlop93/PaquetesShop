# Autenticación, RBAC y Sucursales (T06–T07) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implementar autenticación JWT con bcrypt, RBAC por rol y sucursal, administración de usuarios y sucursales, auditoría y pantalla mínima de login en el frontend, desplegable en el laboratorio Coolify.

**Architecture:** Express 4 + Prisma 6 + Zod con inyección de dependencias en `createApp({ prisma, auth })` para pruebas sin romper el healthcheck existente. Middleware `requireAuth` valida JWT y recarga usuario/sucursales desde PostgreSQL en cada request; `requireRole` y `assertBranchAccess` protegen cada ruta antes de operar. Los endpoints de administración usan transacciones Prisma y `AuditLog`. El frontend añade login mínimo, sesión en memoria y selector de sucursal filtrado por `UserBranch`.

**Tech Stack:** Node 22, TypeScript 5.9, Express 4, Prisma 6, PostgreSQL 16, Zod, `bcryptjs`, `jsonwebtoken`, `express-rate-limit`, Vitest, Supertest, React 19 + Vite 8.

**Spec:** `docs/spec/HANDOFF_PROYECTO_PAQUETES_JINOTEGA.md` (§2.3, §3.13, §5, §6) y `docs/spec/REQUERIMIENTOS_TECNICOS_COMPLETOS.md` (§3.1–§3.3, §9 T06–T07, §10 endpoints).

## Global Constraints

- Nunca commitear en `main`; trabajar en rama `2026-12-17-auth-rbac-sucursales`.
- Node 22 en Docker; TypeScript 5.x; sin Puppeteer/Chromium.
- Secretos solo en `.env`/Coolify; `.env.example` sin valores reales. `JWT_SECRET` mínimo 32 caracteres en producción; nunca loguear contraseñas, hashes ni JWT.
- Hash de contraseña con `bcryptjs` cost `10`. Comparación siempre con `bcrypt.compare`; login fallido responde `401 {"error":"CREDENTIALS_INVALID"}` genérico.
- JWT `HS256`, expiración configurable `8h`–`12h` (default `8h`), claims `{ sub, role, branchId, employeeId }`.
- `branchId` en JWT es la sucursal activa elegida al login. `ADMIN` puede operar cualquier sucursal activa; los demás roles solo sucursales asignadas en `UserBranch`. Backend valida en cada request, nunca confía en el frontend.
- Una empresa, varias sucursales, sin `tenantId`; una sola `Branch.isMain=true` (ya hay índice único parcial SQL). No borrar sucursales.
- Rate limit login: `10 intentos / 15 min` por IP; rate limit global: `1000 req / 15 min` por IP; `trust proxy` = 1 para IP real detrás de Caddy/nginx.
- Respuestas de error JSON `{ error: string }`; validación Zod responde `400 {"error":"VALIDATION_ERROR"}` sin stack ni datos sensibles.
- Tests con PostgreSQL real usan `TEST_DATABASE_URL` (PostgreSQL 16 embebido en `127.0.0.1:55432` o contenedor). Tests sin DB no requieren Postgres.
- Cada tarea cierra con tests verdes, `npm.cmd --workspace backend run typecheck`, `npm.cmd --workspace backend run build`, `npm.cmd --workspace frontend run build` y commit.

## Review Focus

1. **Escalada de privilegios:** un no-ADMIN no puede listar/crear/editar usuarios ni sucursales ajenas; token manipulado o usuario desactivado no pasa `requireAuth`. Lo cubren Tasks 2, 4 y 5.
2. **Enumeración de usuarios/secretos:** login con usuario inexistente y contraseña incorrecta devuelve mismo 401; respuestas y logs nunca incluyen `passwordHash` ni contraseña. Lo cubren Tasks 3 y 5.
3. **Rate limit detrás de proxy:** `X-Forwarded-For` falsificado no evade el límite de login con `trust proxy = 1`; el intento 11 se rechaza con 429. Lo cubre Task 3.
4. **Invariante de administrador y sucursal principal:** no se puede desactivar/degradar al último ADMIN activo ni dejar dos `isMain=true`. Lo cubren Tasks 4 y 5.
5. **Token con sucursal revocada:** si a un usuario se le quita una sucursal o se desactiva su sucursal, un JWT previo no le permite seguir operando en ella. Lo cubre Task 2.

---

### Task 1: Dependencias, configuración de auth y Prisma inyectable

**Files:**
- Modify: `backend/package.json`, `backend/src/config/env.ts`, `backend/src/app.ts`, `backend/src/server.ts`
- Create: `backend/src/db/prisma.ts`, `backend/src/types/express.d.ts`
- Modify: `.env.example`, `deploy/coolify/.env.example`, `docker-compose.yml`, `deploy/coolify/docker-compose.yml`
- Test: `backend/tests/env.test.ts`, `backend/tests/auth-config.test.ts`

**Interfaces:**
- `parseEnv(raw): AppEnv` añade `JWT_SECRET: string` (min 32, obligatorio en `production`; en development/test default solo si se permite? no: default `'dev-only-change-me-...'` solo fuera de producción) y `JWT_EXPIRES_IN` (`'8h'|'9h'|'10h'|'11h'|'12h'` default `'8h'`).
- `createApp(options?: { prisma?: PrismaClient; jwtSecret?: string; jwtExpiresIn?: string }): express.Express`.
- `server.ts` usa `parseEnv(process.env)` y pasa `jwtSecret`/`jwtExpiresIn` y Prisma singleton.
- `express.json({ limit: '1mb' })`, `app.set('trust proxy', 1)`, `x-powered-by` off.

- [ ] **Step 1: Write failing tests** en `backend/tests/auth-config.test.ts`: (a) `parseEnv({ NODE_ENV: 'production', PORT: '3000' })` lanza error por `JWT_SECRET`; (b) `parseEnv` con `JWT_SECRET` de 40 chars y `JWT_EXPIRES_IN=8h` devuelve valores; (c) `JWT_EXPIRES_IN=7h` o `13h` falla; (d) `createApp()` sin opciones mantiene `GET /api/v1/health` → 200 `{ok:true}`; (e) compose raíz y Coolify incluyen `JWT_SECRET: ${JWT_SECRET}` y `JWT_EXPIRES_IN`.
- [ ] **Step 2: Run tests, ver fallo esperado** `npm.cmd --workspace backend test -- auth-config.test.ts env.test.ts` → FAIL por env incompleto/módulo.
- [ ] **Step 3: Instalar dependencias** `npm.cmd install --workspace backend jsonwebtoken express-rate-limit` y `npm.cmd install --workspace backend -D @types/jsonwebtoken` (usar `npm.cmd`).
- [ ] **Step 4: Implementar** `backend/src/config/env.ts` con Zod refine de producción para `JWT_SECRET`; `backend/src/db/prisma.ts` exporta `getPrisma()` singleton; `backend/src/app.ts` acepta opciones y las adjunta a `app.locals` para las rutas; `server.ts` actualizado. Añadir `JWT_EXPIRES_IN=8h` a `.env.example` y compose (extra variable env en backend); actualizar `env.test.ts` con `JWT_SECRET` de prueba.
- [ ] **Step 5: Verify** test específico PASS, typecheck/build backend PASS, `node scripts/check-safe-tracked.mjs` PASS.
- [ ] **Step 6: Commit** `feat: add auth configuration and injectable app dependencies`.

---

### Task 2: JWT, middleware `requireAuth`/`requireRole`, `assertBranchAccess` y helper de auditoría

**Files:**
- Create: `backend/src/lib/jwt.ts`, `backend/src/middleware/auth.ts`, `backend/src/services/audit.service.ts`, `backend/src/http/errors.ts`
- Modify: `backend/src/types/express.d.ts`
- Test: `backend/tests/db/auth-middleware.test.ts` (usa PostgreSQL real)

**Interfaces:**
- `signAccessToken(payload: { userId; role; branchId; employeeId }, secret, expiresIn): string` y `verifyAccessToken(token, secret): AuthTokenClaims` (HS256, issuer `paquetes-jinotega`, audience `paquetes-erp`).
- `requireAuth(prisma, secret)` middleware: lee `Authorization: Bearer <token>`; verifica firma/exp; carga `User` con `branches` y `employee`; rechaza `401` si token inválido/expirado/usuario inactivo; si `role !== 'ADMIN'` y `token.branchId` no está en `UserBranch` con sucursal activa → `403 {"error":"BRANCH_FORBIDDEN"}`; si `ADMIN` y sucursal no existe/está inactiva → `403`. Asigna `req.auth = { userId, role, branchId, employeeId, branchIds }` (`branchIds` = todas las permitidas para el rol).
- `requireRole(...roles: UserRole[])`: si `req.auth.role` no está → `403 {"error":"FORBIDDEN"}`.
- `assertBranchAccess(auth, branchId): void` lanza `403` si `auth.role !== 'ADMIN'` y `branchId` no está en `auth.branchIds`.
- `writeAuditLog(tx: Prisma.TransactionClient, input: { userId?; action; entityType; entityId; metadata?; ipAddress? }): Promise<void>` (no lanza si falla? sí propaga; nunca recibe contraseñas).

- [ ] **Step 1: Write failing integration tests** en `backend/tests/db/auth-middleware.test.ts` usando `TEST_DATABASE_URL` y fixtures únicos con rollback/limpieza: (a) token válido de usuario activo con sucursal asignada pasa; (b) sin header o Bearer mal formado → 401; (c) token expirado (firmado con `expiresIn: -1`) → 401; (d) usuario desactivado después de emitir token → 401; (e) quitar `UserBranch` después de emitir token → 403 `BRANCH_FORBIDDEN`; (f) ruta con `requireRole('ADMIN')` y token `CAJERO` → 403 `FORBIDDEN`; (g) `ADMIN` accede a cualquier sucursal activa; (h) `writeAuditLog` inserta fila con metadata e IP.
- [ ] **Step 2: Run test, ver fail** `npm.cmd --workspace backend test -- db/auth-middleware.test.ts` (levantar PostgreSQL embebido si no está activo) → FAIL por módulos ausentes.
- [ ] **Step 3: Implementar** los 4 archivos; usar `jsonwebtoken` con `algorithms: ['HS256']`; no aceptar `alg: none`; mensajes de error consistentes.
- [ ] **Step 4: Verify GREEN** test PASS, typecheck PASS.
- [ ] **Step 5: Commit** `feat: add JWT auth middleware and branch access guard`.

---

### Task 3: Rutas `POST /api/v1/auth/login` y `GET /api/v1/auth/me` con rate limit

**Files:**
- Create: `backend/src/routes/auth.routes.ts`, `backend/src/middleware/rateLimit.ts`
- Modify: `backend/src/app.ts`
- Test: `backend/tests/db/auth-routes.test.ts`

**Interfaces:**
- `POST /api/v1/auth/login`: body Zod `{ identifier: string (email o username), password: string min 1, branchId?: string }`; busca usuario por email o username (case-insensitive email/username? usar `email: identifier.toLowerCase()` y `username: identifier`; documentar); si no existe o `!isActive` o `bcrypt.compare` falso → `401 {"error":"CREDENTIALS_INVALID"}`; si `branchId` viene y no está permitido/inactivo → `403 {"error":"BRANCH_FORBIDDEN"}`; si no viene: elegir sucursal asignada activa (preferir `isMain`) o cualquiera activa para ADMIN; si no hay ninguna activa → `403 {"error":"NO_ACTIVE_BRANCH"}`. Actualiza `lastLoginAt`, escribe `AuditLog action='AUTH_LOGIN'` (sin password), responde `200 { token, expiresIn: '8h', user: { id, username, email, fullName, role, employeeId }, branches: [{ id, code, name, active, isMain }] }` (solo permitidas).
- `GET /api/v1/auth/me`: `requireAuth`; responde `{ user, branches, activeBranchId: req.auth.branchId }`.
- Rate limit login: `express-rate-limit` `windowMs: 15*60*1000`, `limit: 10` en `POST /api/v1/auth/login`, respuesta `429 {"error":"TOO_MANY_REQUESTS"}`; global `limit: 1000` en `/api/v1` excepto health? aplicar global a todo `/api`; `standardHeaders: true`, `legacyHeaders: false`.
- `createApp` monta `express.json`, `app.set('trust proxy', 1)`, rutas auth y manejador 404/error JSON.

- [ ] **Step 1: Write failing tests** en `backend/tests/db/auth-routes.test.ts`: crear usuario con `bcrypt.hash(password, 10)` y sucursal asignada. Casos: login por email y por username → 200 con token verificable y sin `passwordHash`/`password`; contraseña mala y usuario inexistente → 401 mismo cuerpo; usuario inactivo → 401; login con `branchId` no asignado para CAJERO → 403; login CAJERO sin `branchId` elige su sucursal; login ADMIN sin `branchId` elige principal; `/auth/me` con token → 200 y branches filtradas; `/auth/me` sin token → 401; 11 intentos fallidos desde misma IP → el 11º 429; `lastLoginAt` actualizado y `AuditLog` creado.
- [ ] **Step 2: Run RED** test falla por rutas ausentes.
- [ ] **Step 3: Implementar** middleware de validación Zod y rutas; montar en `createApp`.
- [ ] **Step 4: Verify GREEN** tests PASS, typecheck PASS.
- [ ] **Step 5: Commit** `feat: add login and current-user auth endpoints`.

---

### Task 4: Sucursales (`/api/v1/branches`) con RBAC y auditoría

**Files:**
- Create: `backend/src/routes/branch.routes.ts`, `backend/src/services/branch.service.ts`
- Modify: `backend/src/app.ts`
- Test: `backend/tests/db/branch-routes.test.ts`

**Interfaces:**
- `GET /api/v1/branches` (`requireAuth`): ADMIN devuelve todas; otros solo asignadas (incluir `active` para saber si están activas; ordenar `isMain desc, code asc`).
- `GET /api/v1/branches/:id` (`requireAuth`): `assertBranchAccess`; 404 si no existe; 403 si no permitida.
- `POST /api/v1/branches` (`requireRole('ADMIN')`): Zod `{ code (uppercase 2-20), name, address, phone, latitude (-90..90), longitude (-180..180), geofenceRadiusM (int 10..5000 default 120), isMain? boolean }`; crea en transacción; si `isMain=true` primero desmarca la principal anterior; `active` siempre true al crear; audita `BRANCH_CREATED`.
- `PATCH /api/v1/branches/:id` (`requireRole('ADMIN')`): Zod parcial de los mismos campos + `active?: boolean`, `isMain?: boolean`. Reglas: si `isMain=true` desmarca la anterior en la misma transacción; no permitir desactivar la sucursal principal si no se designa otra principal activa en la misma operación (rechazar 422 `MAIN_BRANCH_REQUIRED`); no permitir `isMain=false` si es la única principal activa (misma regla); nunca DELETE; audita `BRANCH_UPDATED` con metadata de cambios (sin datos sensibles). 404 si no existe, 409 si `P2002` conflicto de código.
- `DELETE` no existe → 404/405.

- [ ] **Step 1: Write failing tests** en `backend/tests/db/branch-routes.test.ts`: ADMIN lista todas; CAJERO solo asignadas; CAJERO `GET /branches/:id` de otra → 403; CAJERO `POST/PATCH` → 403; ADMIN crea sucursal y aparece; `code` duplicado → 409; crear con `isMain=true` deja una sola principal (consultar DB); desactivar principal sin nueva principal → 422; cambiar principal a otra y desactivar la anterior → 200 y una sola principal; PATCH audita `AuditLog`. Usar transacciones/rollback o limpieza de fixtures.
- [ ] **Step 2: Run RED**.
- [ ] **Step 3: Implementar** servicio y rutas; agregar al `createApp`.
- [ ] **Step 4: Verify GREEN**, typecheck/build PASS.
- [ ] **Step 5: Commit** `feat: add branch management with RBAC and audit`.

---

### Task 5: Usuarios (`/api/v1/users`) solo ADMIN y protección del último administrador

**Files:**
- Create: `backend/src/routes/user.routes.ts`, `backend/src/services/user.service.ts`
- Modify: `backend/src/app.ts`
- Test: `backend/tests/db/user-routes.test.ts`

**Interfaces:**
- `GET /api/v1/users` (`requireRole('ADMIN')`): devuelve usuarios con `{ id, username, email, fullName, role, isActive, lastLoginAt, branches: [{id, code, name, active, isMain}] }`; nunca `passwordHash`; ordenar `fullName`.
- `POST /api/v1/users` (`ADMIN`): Zod `{ username (3-40 regex ^[a-zA-Z0-9._-]+$), email, fullName, role: UserRole, password min 12, branchIds: string[] min 1 }`; verifica que todas las branchIds existan y estén activas; hash bcrypt cost 10; crea usuario + `UserBranch` en transacción; 409 en duplicado; audita `USER_CREATED` (metadata sin password/hash).
- `PATCH /api/v1/users/:id` (`ADMIN`): Zod parcial `{ fullName, email, role, isActive, branchIds }`; si cambia `role`/`isActive`/`branchIds`, validar invariante: no dejar el sistema sin al menos un ADMIN activo; no permitir que el admin autenticado se desactive a sí mismo (`SELF_DEACTIVATION_FORBIDDEN` 422); si `branchIds` viene, debe tener mínimo 1 y todas activas; reemplaza `UserBranch` en transacción; 404 si no existe; audita `USER_UPDATED`.
- `POST /api/v1/users/:id/reset-password` (`ADMIN`): body `{ password: min 12 }`; actualiza hash bcrypt, audita `USER_PASSWORD_RESET`; 200 `{ ok: true }`.
- No endpoint para leer `passwordHash`.

- [ ] **Step 1: Write failing tests** en `backend/tests/db/user-routes.test.ts`: ADMIN crea usuario con branches y login posterior funciona; CAJERO `GET/POST/PATCH/reset` → 403; `GET /users` no contiene `passwordHash`; email/username duplicado → 409; crear con branch inexistente/inactiva → 422; PATCH quita branch y el login por esa branch falla, `/me` refleja branches nuevas; PATCH intenta desactivar al único ADMIN activo → 422; admin intenta autodesactivarse → 422; reset-password cambia hash y permite login con nueva; auditoría registrada.
- [ ] **Step 2: Run RED**, implementar, **GREEN**, typecheck/build.
- [ ] **Step 3: Commit** `feat: add admin user management and password reset`.

---

### Task 6: Frontend mínimo de login, sesión en memoria y selector de sucursal

**Files:**
- Modify: `frontend/src/main.tsx` (o crear `frontend/src/App.tsx`, `frontend/src/api.ts`, `frontend/src/styles.css`)
- Create: `frontend/src/components/LoginPage.tsx`, `frontend/src/components/HomePage.tsx`
- Test: verificación `npm.cmd --workspace frontend run build` (sin runner nuevo en frontend).

**Interfaces:**
- `LoginPage` formulario accesible con campos `Email o usuario`, `Contraseña`, botón `Iniciar sesión`; envía `POST /api/v1/auth/login` con `fetch` (same-origin `'/api/v1/auth/login'`), muestra `Credenciales inválidas` en 401 y `Demasiados intentos` en 429; no guarda token en `localStorage`.
- `HomePage` tras login muestra nombre, rol, selector de sucursal con las `branches` devueltas, botón `Cerrar sesión`; aviso de que los módulos operativos se habilitan en siguientes fases. Token solo en estado React (memoria).
- Estilos simples con colores de marca `#00314A`, `#F46C38`, fondo `#F4F7F9`; sin dependencias nuevas.

- [ ] **Step 1:** Crear componentes y client API; mantener `index.html`/Vite.
- [ ] **Step 2: Verify** `npm.cmd --workspace frontend run build` PASS; backend suite completa PASS; `npm.cmd --workspace backend run typecheck` PASS.
- [ ] **Step 3: Commit** `feat: add minimal login and branch selector UI`.

---

### Task 7: Integración final, documentación de entorno y smoke test de laboratorio

**Files:**
- Modify: `docs/spec/README.md` o `AGENTS.md` solo si hace falta documentar endpoints/auth; no reescribir docs canónicas.
- Verificar `.env.example` y compose con `JWT_EXPIRES_IN=8h`.

- [ ] **Step 1:** Ejecutar suite backend completa con `TEST_DATABASE_URL` (PostgreSQL 16 embebido en `127.0.0.1:55432`), typecheck backend, build backend, build frontend, `node scripts/check-safe-tracked.mjs`.
- [ ] **Step 2:** Revisar diff completo y corregir cualquier hallazgo Critical/Important; commit de correcciones si aplica.
- [ ] **Step 3:** Al mergear a `main`, Coolify redeploy; verificar en laboratorio:
  - `GET https://paquetesshop.rinconmix.store/api/v1/health` → 200 `{"ok":true}`.
  - `GET https://paquetesshop.rinconmix.store/` → login visible.
  - `POST https://paquetesshop.rinconmix.store/api/v1/auth/login` con admin (credenciales no imprimirlas en logs) → 200 y `/api/v1/auth/me` con Bearer → 200.
  - 401 con contraseña incorrecta y rate limit 429 tras 10 intentos fallidos desde la misma IP (probar con moderación; reiniciar backend si se bloquea la IP del lab).
  - `GET /api/v1/branches` con token ADMIN → incluye `JINOTEGA` (`isMain=true`).

## Notas de ejecución

- Prerrequisito de Tasks 2–5: PostgreSQL 16 accesible vía `TEST_DATABASE_URL`. Si el PostgreSQL embebido no está activo, levantarlo con el launcher temporal o usar el Postgres del laboratorio solo para pruebas locales; no ejecutar pruebas destructivas contra la base del laboratorio.
- Las pruebas de DB deben usar fixtures únicos y limpiar en `finally`; no asumir base vacía (el seed puede estar presente). Para probar invariantes de último ADMIN o principal única, aislar en transacciones con rollback o datos únicos propios.
- No incluir secretos reales en tests, commits, logs ni capturas.
